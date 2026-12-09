const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),esbuild=require('esbuild'),{spawn}=require('node:child_process');
const membershipSource=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8'),connect=new Function('require',membershipSource.slice(0,membershipSource.indexOf('const { ConvexHttpClient'))+';return connect;')(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const checkoutSource=fs.readFileSync(path.join(__dirname,'../src/app/checkout/page.tsx'),'utf8');
assert.match(checkoutSource,/id="co-billing-postcode"[\s\S]*?required/,'Details captures one required postcode');
assert.match(checkoutSource,/<DeliveryPostcodeSelector\b/,'Fulfilment renders the dedicated delivery postcode selector');
assert.match(checkoutSource,/data-testid="checkout-delivery-auto-preview"[\s\S]*One-way delivery[\s\S]*Delivery \+ collection/,'Fulfilment presents one-way and round-trip fares as an optional upsell');
const rentalHarness=require('./lib/rentalTestHarness.cjs'),inventoryUnit=rentalHarness.put('inventory_units',{active:true,quantityOwned:1}),shortNoticeListing=rentalHarness.put('listings',{title:'Short-notice rental fixture',active:true,stockMappingStatus:'complete',pricing:{daily:100},depositAmount:0,components:[{inventoryUnitId:inventoryUnit._id,qty:1}]}),catalogApi=rentalHarness.load('convex/catalog.ts'),checkoutApi=rentalHarness.load('convex/checkout.ts');
assert.equal(rentalHarness.load('src/lib/legal.ts').IMMEDIATE_CLAIM_LEGAL_VERSION,'2026-11-v34','The visual fixture must track the current checkout legal version');
const quoteContext={db:rentalHarness.db,runQuery:async(reference,args)=>{if(reference==='settings.get')return {rentalCheckoutEnabled:true};if(reference==='accounts._byEmail')return null;if(reference==='catalog.repriceLines')return catalogApi.repriceLines.handler(quoteContext,args);throw Error(`Unexpected quote query ${reference}`)}};
const londonDate=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(value),todayLondon=londonDate(new Date()),tomorrowDate=new Date(`${todayLondon}T12:00:00Z`);tomorrowDate.setUTCDate(tomorrowDate.getUTCDate()+1);const tomorrowLondon=londonDate(tomorrowDate);
let quoteChain=Promise.resolve();
function authoritativeQuote(args){const next=quoteChain.then(async()=>{const originalNow=Date.now;try{Date.now=()=>Date.parse(`${todayLondon}T08:00:00Z`);const result=await checkoutApi.priceQuote.handler(quoteContext,args);return{...result,combinedTotalDue:result.combinedTotalDue??result.totalDue,items:result.items??[],savedCardLimit:50,replacementValue:800,securityPolicyVersion:'setup-intent-v1',depositAmount:0,depositHoldAmount:0,cancellationProtectionEnabled:result.cancellationProtectionEnabled??false,cancellationProtectionFee:result.cancellationProtectionFee??0,quotedDeliveryFee:result.quotedDeliveryFee??0,deliveryGroups:result.deliveryGroups??[],recommendations:result.recommendations??[]}}finally{Date.now=originalNow}});quoteChain=next.catch(()=>{});return next}
const mockModules={
 "@/components/icons":`export const IconLock=()=> <span aria-hidden="true">▣</span>;export const IconCheck=()=> <span aria-hidden="true">✓</span>;export const IconTruck=()=> <span aria-hidden="true">↗</span>;export const IconPin=()=> <span aria-hidden="true">⌖</span>;export const IconArrowRight=()=> <span aria-hidden="true">→</span>;export const IconX=()=> <span aria-hidden="true">×</span>;`,
 "@/components/SmartImage":`export function SmartImage({src,alt,...props}){return <img src={src} alt={alt} {...props}/>}`,
 "@/components/SiteHeader":`export function SiteHeader(){return <header className="border-b border-white/10 bg-black px-4 py-3 text-sm">DB CINEMA <span className="ml-2 text-white/45">/ Checkout</span></header>}`,
 "@/components/CheckoutMembership":`export function CheckoutMembership(){return <div className="rounded-xl border border-white/10 bg-white/[.02] p-3 text-xs text-white/65">Membership is optional</div>}`,
 "@/components/CheckoutLoopBanner":`export function CheckoutLoopBanner(){return <div className="h-1 bg-accent-400/30" aria-hidden="true"/>}`,
 "@/components/plans/CartPlanning":`export function BasketRecoveryStatus(){return null}`,
 "@/components/cart/CheckoutStatus":`import {IMMEDIATE_CLAIM_LEGAL_VERSION} from '@actual/legal';export {CancellationProtectionSummary} from '@actual/checkout-status';export const CHECKOUT_PAUSED_MESSAGE='Checkout is temporarily paused because we can’t confirm equipment availability. Your basket is saved.';export function useCheckoutStatus(){return{enabled:!new URLSearchParams(location.search).has('paused'),loading:false,cancellationProtection:true,cancellationPolicyVersion:IMMEDIATE_CLAIM_LEGAL_VERSION}};export function CheckoutPauseNotice(){return <p data-testid="checkout-paused-notice">{CHECKOUT_PAUSED_MESSAGE}<a href="/contact">Contact the team</a></p>}`,
 "@/components/cart/CheckoutCode":`export function CheckoutCode(){return null}`,
 "@/components/cart/useBasketPrice":`export function useBasketPrice(enabled=true){window.__basketPriceEnabled=enabled;return{loading:false,quote:window.__basketQuote??null,recommendations:[],unavailableListingIndices:[]}}`,
 "@/components/cart/CartItemDates":`export function CartItemDates(){return null}`,
 "@/components/cart/useCartStockCheck":`export function useCartStockCheck(items){const unavailable=new URLSearchParams(location.search).has('unavailable');const availability=Object.fromEntries(items.map(i=>[i.listingId,{ok:!unavailable}]));return{ready:!unavailable,checking:false,error:null,needsTimes:items.some(i=>!i.pickupTime||!i.returnTime),invalidTimeOrder:false,availability,lineAvailability:items.map(()=>({ok:!unavailable})),unavailableItems:[],recheck:async()=>{}}}`,
 "@/components/account/AccountProvider":`export function useAccount(){if(window.__accountOverride)return window.__accountOverride;const state=new URLSearchParams(location.search).get('account'),signedIn=state==='existing';return{token:signedIn||state==='pending'?'fixture-account-token':null,me:signedIn?{_id:'fixture-account',email:'renter@example.invalid',name:'Checkout Renter',phone:'+447700900123',address:'London SW1A 1AA',avatarUrl:null,idVerified:false,membershipActive:false}:null,loading:false}}`,
 "@/components/account/useFreshVerification":`export function useFreshVerification(){return false}`,
 "@/lib/legal":`import {AGREEMENTS as actual,LEGAL_VERSION,IMMEDIATE_CLAIM_LEGAL_VERSION} from '@actual/legal';export {COMPANY_CANCELLATION_GUARANTEE_LEGAL_VERSIONS} from '@actual/legal';export const AGREEMENTS=actual;export function agreementsForSecurityPolicy(){return actual.map(doc=>({...doc,version:doc.version===LEGAL_VERSION?IMMEDIATE_CLAIM_LEGAL_VERSION:doc.version}))}`,
 "../../../shared/rentalAgreement":`export const DELIVERY_TERMS_VERSION='delivery-v1';export const DELIVERY_ACCEPTANCE_TEXT='I accept the quoted delivery and collection terms for this address.'`,
 "../../../shared/rentalDeliveryQuote":`export function deliveryQuoteTerms(base,legs){return base+' '+(legs==='one_way'?'This quote covers delivery to your address only. Return the equipment at the agreed time in Trafalgar Square. We will share the exact meeting point after payment, verification and booking confirmation.':'This quote covers courier delivery to your address and courier collection at the agreed return time.')}`,
 "@/lib/pricing":`export function formatGbp(value){return new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(Number(value)||0)};export function depositFor(){return 50};export function depositChargeFor(){return 0};export function smallDamageHold(){return 0}`,
 "@/lib/checkoutDraft":`export function checkoutPaymentItems(items,timestamp){return items.map(item=>({listingId:item.listingId,title:item.title,start:timestamp(item.start),end:timestamp(item.end),qty:1,total:item.total,deposit:item.deposit,offerType:item.offerType,pickupTime:item.pickupTime,returnTime:item.returnTime}))};export function browserCheckoutStorage(){return (process.env.NEXT_PUBLIC_CHECKOUT_PROFILE_PHOTO_REQUIRED==='true'||new URLSearchParams(location.search).has('stale-code'))?window.localStorage:{getItem(){return null},setItem(){},removeItem(){}}};export function readCheckoutDraft(_storage,scope){(window.__draftScopes??=[]).push(scope);return null};export function saveCheckoutDraft(){}`,
 "@/components/checkout/NextAvailableRentalOptions":`export function NextAvailableRentalOptions(){return null}`,
 "@/components/cart/ReplacementSets":`export function ReplacementSets({item}){return <div data-testid="replacement-group">{item.title}</div>}`,
 "@/lib/dates":`export function dayMs(value){return Date.parse(value+'T00:00:00.000Z')};export function rentalDayMs(value){return Date.parse(value.slice(0,10)+'T00:00:00.000Z')};export function daysInclusive(a,b){return Math.round((dayMs(b)-dayMs(a))/86400000)+1};export function addDaysIso(value,days){const date=new Date(dayMs(value)+days*86400000);return date.toISOString().slice(0,10)}`,
 "../../../shared/rentalDuration":`export function rentalPricingDays(){return 2}export const isRentalDayCount=days=>Number.isSafeInteger(days)&&days>0`,
 "../../../shared/rentalAgreementRelease":`export const RENTAL_DRAFT_RELEASE_READY=true`,
 "@/lib/checkoutStartResult":`export function checkoutStartDestination(result){return result.url}`,
 "@/lib/site":`export const HOURS_SENTENCE='09:00–22:00, every day';export const PICKUP_SLOTS=['09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00','19:00','20:00','21:00','22:00']`,
 "@/components/account/useCreditBalance":`export function useCreditBalance(){return null}`,
 "../../../shared/rentalSecurity":`export const ASSESSMENT_SECURITY_POLICY_VERSION='assessment-v1';export const SECURITY_POLICY_VERSION='setup-intent-v1';export const SETUP_INTENT_SECURITY_POLICY_VERSION=SECURITY_POLICY_VERSION;export const IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION='claim-v1';export const REFUNDABLE_DEPOSIT_POLICY_VERSION='deposit-v1';export function hasCashDepositPolicy(){return false};export function isCardHoldSecurityPolicy(){return false};export function isSetupIntentSecurityPolicy(version){return version===SECURITY_POLICY_VERSION};export function isImmediateClaimSecurityPolicy(){return true};export function savedCardChargeLimit(){return 50};export function immediateClaimSecurityLimit(){return 50};export function setupIntentSecurityLimit(){return 50}`,
 "../../../shared/membershipSelection":`export function accountPricingContext(){return{}};export function shouldResetMembershipPreference(){return false};export function membershipOfferContext(){return'fixture'};export function membershipRecommendationPreview(){return[]}`,
 "@/lib/session":`export function getSessionId(){return'synthetic-session'};export function getCheckoutRecoverySessionId(){return'synthetic-checkout-session'}`,
 "next/link":`export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`,
 "@/components/cart/CartProvider":`import React from 'react';const image='https://pub-761e4d18b3b84542809dddc11936a8df.r2.dev/listings/1011153/0.jpg';const item={key:'fixture-camera',listingId:'listing-camera',slug:'sony-fx3-camera',title:'Sony FX3 cinema camera',heroImage:image,start:'2030-11-06',end:'2030-11-07',days:2,perDay:100,total:200,deposit:50};const lens={key:'fixture-lens',listingId:'listing-lens',slug:'sony-24-70-lens',title:'Sony 24–70mm cinema lens',heroImage:image,start:item.start,end:item.end,days:2,perDay:35,total:70,deposit:0};const fixture={key:'short-notice-line',listingId:${JSON.stringify(shortNoticeListing._id)},slug:'short-notice-rental-fixture',title:'Short-notice rental fixture',heroImage:image,days:1,perDay:100,total:100,deposit:0,pickupTime:'10:00',returnTime:'12:00'};const scenario=window.__checkoutFixtureScenario;let promo=new URLSearchParams(location.search).get('stale-code');let lines=scenario? [{...fixture,start:scenario==='same-day'?window.__todayLondon:window.__tomorrowLondon,end:scenario==='same-day'?window.__todayLondon:window.__tomorrowLondon}]:[{...item},{...lens}];window.__cartLines=lines;let listeners=new Set();const notify=()=>{window.__cartLines=lines;listeners.forEach(listener=>listener())};export function useCart(){React.useSyncExternalStore(listener=>{listeners.add(listener);return()=>listeners.delete(listener)},()=>lines,()=>lines);const subtotal=lines.reduce((sum,line)=>sum+line.total,0);return{items:lines,subtotal,eligibleSubtotal:subtotal,checkoutScope:window.__accountOverride?.token&&!window.__accountOverride?.me?null:window.__accountOverride?.me?'account:'+window.__accountOverride.me._id:new URLSearchParams(location.search).get('account')==='existing'?'account:fixture-account':new URLSearchParams(location.search).get('account')==='pending'?null:'guest',membership:null,setMembership(){},promo,async setPromoAsync(code){window.__promoWrites=(window.__promoWrites??0)+1;if(window.__failPromoRemove)throw Error('fixture write failed');promo=code;lines=[...lines];notify()},isOpen:true,close(){},remove(key){lines=lines.filter(line=>line.key!==key);notify()},async removeAsync(key){lines=lines.filter(line=>line.key!==key);notify()},clear(){lines=[];notify()},async updateDatesAsync(key,start,end,total,pickupTime,returnTime){lines=lines.map(line=>line.key===key?{...line,start,end,total,pickupTime,returnTime}:line);notify()},async updateAllTimesAsync(pickupTime,returnTime,totals){lines=lines.map((line,index)=>({...line,pickupTime,returnTime,total:totals[index]}));notify()}}}`
};
mockModules["@/components/cart/CartProvider"] = mockModules["@/components/cart/CartProvider"].replace("return{items:lines", "return{hydrated:true,checkoutBasketIsCurrent:()=>true,items:lines");
mockModules["@/components/cart/CartProvider"] = mockModules["@/components/cart/CartProvider"].replace("export function useCart()", "window.__setCartFixture=next=>{lines=next;notify()};export function useCart()");
mockModules["@/components/cart/CartProvider"] = mockModules["@/components/cart/CartProvider"]
  .replace("import React from 'react';", "import React from 'react';import{assertReplacementSnapshot}from './shared/cartReplacementSet';")
  .replace("async removeAsync(key)", "async removeManyAsync(keys,expected){if(expected.scope!=='guest')throw Error('wrong fixture scope');assertReplacementSnapshot(lines,expected.basket);window.__removedAccessoryKeys=keys;lines=lines.filter(line=>!keys.includes(line.key));notify()},async removeAsync(key)");
const bundleEntry=`import React from 'react';import{createRoot}from'react-dom/client';import CheckoutPage from './src/app/checkout/page';import{CartDrawer}from './src/components/cart/CartDrawer';import{CartStockNotice}from './src/components/cart/CartStockNotice';const fixtureAction=window.__action;window.__action=ref=>async args=>{if(ref==='checkout.priceQuote'&&args.promoCode&&new URLSearchParams(location.search).has('stale-code')){window.__actions.push({ref,args});throw {data:{code:'CHECKOUT_PROMO_UNAVAILABLE',message:'fixture private eligibility reason'}}}if(ref==='checkout.deliveryBenefitPreview'&&location.search.includes('benefit')){const tier=window.__accountOverride?.me?.membershipTier;if(args.deliveryPostcode==='SW1A1AA'&&!tier)await new Promise(resolve=>setTimeout(resolve,900));return location.search.includes('zero')?{oneWay:0,roundTrip:0}:tier==='pro'?{oneWay:3,roundTrip:6}:args.deliveryPostcode==='SW1A1AA'?{oneWay:4,roundTrip:8}:{oneWay:5,roundTrip:10}}if(ref==='rentalRequests.requestAdditionReview'){window.__actions.push({ref,args});if(window.__failEquipmentEnquiry){window.__failEquipmentEnquiry=false;throw Error('fixture acknowledgement lost')}if(window.__waitEquipmentEnquiry)await new Promise(resolve=>{window.__finishEquipmentEnquiry=resolve});return {messageId:'fixture-equipment-message'}}const result=await fixtureAction(ref)(args);if(ref==='delivery.quote'){if(window.__deliveryDelay)await new Promise(resolve=>setTimeout(resolve,window.__deliveryDelay));const fee=args.deliveryLegs==='one_way'?6:12;return{...result,...(location.search.includes('benefit')?{previewProof:'fixture-proof'}:{}),fee,groups:result.groups.map(group=>({...group,fee}))}}return result};const fixtureQuery=window.__query;window.__query=(ref,args)=>{
  if(ref!=='rentalRequests.checkoutOverlap')return fixtureQuery(ref,args);
  if(args==='skip')return undefined;
  (window.__overlapQueries??=[]).push(args);
  if(new URLSearchParams(location.search).get('overlap')!=='fixture')return undefined;
  if(window.__overlapLoading)return undefined;
  if(args.token!=='fixture-account-token')return {rentals:[]};
  return {rentals:window.__overlapOverride??[
    {bookingId:'fixture-pending-rental',status:'pending_verification',start:Date.UTC(2030,10,6),end:Date.UTC(2030,10,8),enquiryLineIndexes:[1]},
    {bookingId:'fixture-active-rental',status:'active',start:Date.UTC(2030,10,5),end:Date.UTC(2030,10,7),enquiryLineIndexes:[0,1]}
  ]};
};createRoot(document.getElementById('root')).render(location.pathname==='/stock-notice'?<main className="p-4"><CartStockNotice error={true} checking={false} onRetry={()=>window.__stockRetry=(window.__stockRetry||0)+1}/></main>:location.pathname==='/cart'?<CartDrawer/>:<CheckoutPage/>);`;
 const quote=args=>{const items=(args.items??[]).map(item=>({...item,total:item.total,dailyRate:item.listingId==='listing-camera'?100:35}));const fee=args.fulfilment==='delivery'?(args.deliveryLegs==='one_way'?6:12):0;return{quoteProof:args.fulfilment==='delivery'&&!args.address?undefined:'synthetic-quote-proof',quoteSemantic:JSON.stringify(args),items,subtotal:items.reduce((sum,item)=>sum+item.total,0),totalReduction:0,membershipSignupOfferSaving:0,membershipFee:0,combinedTotalDue:items.reduce((sum,item)=>sum+item.total,0)+fee,availableAccountCredit:0,creditApplied:0,membershipCreditApplied:0,refundCreditApplied:0,earnedCreditApplied:0,depositAmount:0,depositHoldAmount:0,savedCardLimit:50,replacementValue:800,securityPolicyVersion:'setup-intent-v1',cancellationProtectionEnabled:false,cancellationProtectionFee:0,quotedDeliveryFee:fee,deliveryGroups:fee?[{start:Date.UTC(2030,10,6),end:Date.UTC(2030,10,7),fee}]:[],recommendations:[]}};
(async()=>{
 const root=path.resolve(__dirname,'..');let actionCalls=[];
 const plugin={name:'checkout-fixtures',setup(build){
  build.onResolve({filter:/^@actual\/checkout-status$/},()=>({path:path.join(root,'src/components/cart/CheckoutStatus.tsx')}));
  build.onResolve({filter:/^@actual\/legal$/},()=>({path:path.join(root,'src/lib/legal.ts')}));
  build.onResolve({filter:/^\.\/CartProvider$/},()=>({path:'@/components/cart/CartProvider',namespace:'fixture'}));
  build.onResolve({filter:/^\.\/CartItemDates$/},()=>({path:'@/components/cart/CartItemDates',namespace:'fixture'}));
  build.onResolve({filter:/^\.\/useBasketPrice$/},()=>({path:'@/components/cart/useBasketPrice',namespace:'fixture'}));
  build.onResolve({filter:/^\.\/CheckoutStatus$/},()=>({path:'@/components/cart/CheckoutStatus',namespace:'fixture'}));
  build.onResolve({filter:/^\.\.\/CheckoutMembership$/},()=>({path:'@/components/CheckoutMembership',namespace:'fixture'}));
  build.onResolve({filter:/^convex\/react$/},()=>({path:'convex-react',namespace:'fixture'}));
  build.onLoad({filter:/^convex-react$/,namespace:'fixture'},()=>({loader:'js',resolveDir:root,contents:`import {useCallback} from 'react';export const useQuery=(ref,args)=>window.__query(ref,args);export const useQueries=requests=>Object.fromEntries(Object.entries(requests).map(([key,{query,args}])=>[key,window.__query(query,args)]));export const useAction=ref=>useCallback(args=>ref==='sync.refreshCartStock'?Promise.resolve({checkedAt:Date.now(),lines:args.items.map(()=>({ok:true}))}):ref==='sync.refreshCartDurationStock'?Promise.resolve({checkedAt:Date.now(),available:true,otherUnconfirmedIndices:[]}):window.__action(ref)(args),[ref]);export const useMutation=ref=>window.__action(ref);export const useConvex=()=>({query:async()=>null});`}));
  build.onResolve({filter:/^@cvx\/_generated\/api$/},()=>({path:'generated-api',namespace:'fixture'}));
  build.onLoad({filter:/^generated-api$/,namespace:'fixture'},()=>({loader:'js',contents:`export const api=new Proxy({}, {get:(_,namespace)=>new Proxy({}, {get:(_,name)=>String(namespace)+'.'+String(name)})});`}));
  build.onResolve({filter:/^next\/link$/},()=>({path:'next-link',namespace:'fixture'}));
  build.onLoad({filter:/^next-link$/,namespace:'fixture'},()=>({loader:'jsx',resolveDir:root,contents:mockModules['next/link']}));
  for(const [specifier,contents] of Object.entries(mockModules))build.onResolve({filter:new RegExp('^'+specifier.replace(/[.*+?^${}()|[\\]\\\\]/g,'\\$&')+'$')},()=>({path:specifier,namespace:'fixture'})),build.onLoad({filter:new RegExp('^'+specifier.replace(/[.*+?^${}()|[\\]\\\\]/g,'\\$&')+'$'),namespace:'fixture'},()=>({loader:'jsx',resolveDir:root,contents}));
 }};
 const bundle=await esbuild.build({stdin:{contents:bundleEntry,resolveDir:root,loader:'tsx'},bundle:true,write:false,outdir:'/fixture',platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NEXT_PUBLIC_CONVEX_URL':JSON.stringify('https://fixture.convex.cloud'),'process.env.NEXT_PUBLIC_CONVEX_SITE_URL':JSON.stringify('https://photos.fixture.invalid'),'process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_REVIEW':JSON.stringify('false'),'process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT':JSON.stringify('false'),'process.env.NEXT_PUBLIC_CHECKOUT_PROFILE_PHOTO_REQUIRED':JSON.stringify(process.env.DBC_TEST_PHOTO_FLAG==='true'?'true':'false'),'process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID':JSON.stringify(''),'process.env.NEXT_PUBLIC_GA_DEBUG':JSON.stringify('false')},loader:{'.module.css':'local-css'},plugins:[plugin]});
 const cssFile=bundle.outputFiles.find(file=>file.path.endsWith('.css'));assert(cssFile,'Time picker CSS module must be bundled');const jsFile=bundle.outputFiles.find(file=>file.path.endsWith('.js'));assert(jsFile,'Checkout fixture JS must be bundled');
 const globalCss=await require('postcss')([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 const server=http.createServer(async(req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(jsFile.text)}if(req.url==='/style.css'){res.setHeader('content-type','text/css');return res.end(globalCss.css+'\n'+cssFile.text)}if(req.url==='/api/price-quote'&&req.method==='POST'){let raw='';for await(const chunk of req)raw+=chunk;try{const result=await authoritativeQuote(JSON.parse(raw));res.setHeader('content-type','application/json');return res.end(JSON.stringify(result))}catch(error){res.statusCode=400;res.setHeader('content-type','application/json');return res.end(JSON.stringify({error:error.message}))}}const requestUrl=new URL(req.url,'http://fixture.local'),scenario=requestUrl.searchParams.get('scenario'),date=scenario==='same-day'?todayLondon:tomorrowLondon;let basketQuote=null;if(scenario){basketQuote=await authoritativeQuote({items:[{listingId:shortNoticeListing._id,title:shortNoticeListing.title,start:Date.parse(`${date}T00:00:00Z`),end:Date.parse(`${date}T00:00:00Z`),qty:1,total:100,deposit:0,pickupTime:'10:00',returnTime:'12:00'}],customerEmail:'',fulfilment:'pickup'})}res.setHeader('content-type','text/html');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script>window.__checkoutFixtureScenario=${JSON.stringify(scenario)};window.__todayLondon=${JSON.stringify(todayLondon)};window.__tomorrowLondon=${JSON.stringify(tomorrowLondon)};window.__basketQuote=${JSON.stringify(basketQuote)};window.__actions=[];window.__query=(ref,args)=>ref==='settings.get'?{checkoutEnabled:true,checkoutProfilePhotoRequired:${JSON.stringify(process.env.DBC_TEST_PHOTO_FLAG==='true')},setupIntentSecurityEnabled:true,cardHoldSecurityEnabled:false,assessmentSecurityEnabled:false,refundableDepositEnabled:false,cancellationProtectionEnabled:false,deliveryTimedTripPricing:location.search.includes("timed-delivery")}:ref==='availability.forCheckoutTimeSlots'?{stockStatus:'fresh',pickupSlots:['10:00'],returnSlots:['12:00'],pickupBoundarySlots:['10:00'],returnBoundarySlots:['12:00'],validPairs:[{pickupTime:'10:00',returnTime:'12:00'}]}:ref==='availability.forTimeSlots'?{available:true,pickupSlots:['09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00','19:00','20:00','21:00','22:00'],returnSlots:['09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00','19:00','20:00','21:00','22:00'],validPairs:[]}:undefined;window.__action=ref=>async args=>{window.__actions.push({ref,args});if(ref==='checkout.priceQuote'){if(window.__checkoutFixtureScenario)return fetch('/api/price-quote',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)}).then(async response=>{if(!response.ok)throw Error((await response.json()).error);window.__serverQuote=await response.json();return window.__serverQuote});return new Promise(resolve=>setTimeout(()=>resolve((${quote.toString()})(args)),800))}if(ref==='delivery.quote')return{ok:true,fee:12.00,quotedPostcode:'SW1A1AA',groups:[{start:Date.UTC(2030,10,6),end:Date.UTC(2030,10,7),fee:12,oneWay:6,oneWayFee:6,roundTripFee:12,vehicleLabel:'car',km:2}]};if(ref==='checkout.start')return{url:'https://payments.fixture.invalid'};return null}</script><script src="/bundle.js"></script>`)});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-checkout-visual-')),chromePath=process.env.DBC_CHROME_PATH||process.env.CHROME_BIN||(['/usr/bin/google-chrome','/opt/google/chrome/chrome','/snap/bin/chromium'].find(candidate=>fs.existsSync(candidate))??'chromium'),chrome=spawn(chromePath,['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','pipe','pipe'],detached:true});let browser,chromeError=null,chromeOutput='';for(const stream of [chrome.stdout,chrome.stderr])stream.on('data',chunk=>{chromeOutput=(chromeOutput+chunk.toString()).slice(-8000)});chrome.once('error',error=>{chromeError=error});
 const output='/tmp/dbc-checkout-visual';fs.mkdirSync(output,{recursive:true});
 try {
  let port;
  for (let attempt = 0; attempt < 100; attempt++) {
    let filePort;
    try {
      filePort = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').match(/^(\d+)\r?\n/)?.[1];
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
  assert(port,`Browser did not expose a DevTools port (${chromePath}; exit=${chrome.exitCode}; signal=${chrome.signalCode}; spawnError=${chromeError?.message||'none'}). ${chromeOutput}`);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');browser.on(message=>{if(message.method==='Runtime.exceptionThrown')console.error(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text)});if(process.env.DBC_TEST_PHOTO_FLAG==='true'){const {checkoutPaymentFingerprint}=rentalHarness.load('src/lib/checkoutResume.ts');const fingerprint=checkoutPaymentFingerprint([{key:'short-notice-line',listingId:shortNoticeListing._id,start:tomorrowLondon,end:tomorrowLondon,pickupTime:'10:00',returnTime:'12:00'}],null,null,'guest');await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`localStorage.setItem('dbc_checkout_payment_v1',JSON.stringify({sessionId:'cs_fixture_previous',basket:${JSON.stringify(fingerprint)},savedAt:Date.now()}))`})}await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}${process.env.DBC_TEST_PHOTO_FLAG==='true'?'/?scenario=tomorrow':'/?address-lookup'}`});
  async function until(expression,label){for(let attempt=0;attempt<80;attempt++){if(await browser.evaluate(expression))return;await wait(100)}throw Error(label)}
  if (process.env.DBC_CHECKOUT_OVERLAP_ONLY === '1') {
    const target = `http://127.0.0.1:${server.address().port}/`;
    for (const account of ['', 'pending']) {
      await browser.cmd('Page.navigate', {url:`${target}?overlap=fixture&account=${account}`});
      await until(`!!document.querySelector('[data-testid="checkout-summary"]')`, 'Checkout has loaded');
      assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-overlap"]')`), false, 'Guest and unconfirmed sessions do not expose rentals');
      assert.equal(await browser.evaluate(`window.__overlapQueries?.length ?? 0`), 0, 'No overlap lookup runs without a verified signed-in account');
    }
    await browser.cmd('Page.navigate', {url:`${target}?overlap=fixture&account=existing`});
    await until(`!!document.querySelector('[data-testid="checkout-overlap"]')`, 'Signed-in checkout shows overlapping rentals');
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,pickupTime:undefined,returnTime:undefined})))`);
    await until(`!!document.querySelector('[data-testid="checkout-overlap"]')`, 'Dates alone qualify before pickup or return times are set');
    const overlapQuery = await browser.evaluate(`window.__overlapQueries.at(-1)`);
    assert.deepEqual(Object.keys(overlapQuery).sort(), ['lines','token']);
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
      if (width === 320) assert(await browser.evaluate(`(() => {const due=document.querySelector('[data-testid="checkout-due"]');if(due?.textContent!=='Calculating…')return true;const range=document.createRange();range.selectNodeContents(due);return range.getClientRects().length===1})()`), 'The total status does not split a word above the callout on short phones');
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
    await browser.evaluate(`window.__waitEquipmentEnquiry=true;document.querySelectorAll('[data-testid="checkout-enquiry-send"]')[0].click()`);
    await until(`!!window.__finishEquipmentEnquiry`, 'The second rental enquiry is in flight');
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
    await browser.evaluate(`window.__overlapLoading=false;window.__accountOverride={token:'separate-account-token',me:{_id:'separate-account',email:'another-renter@example.invalid'},loading:false};window.__setCartFixture([...window.__cartLines])`);
    await until(`window.__overlapQueries.at(-1)?.token==='separate-account-token'`,'An account switch scopes the lookup to the new session');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-overlap"]')`), false, "A new account does not inherit the previous renter's card");
    console.log("PASS styled checkout overlap at 320px, 390px and 1440px: owned rental links, guest/session privacy, date-only lookup and separate choice reset. Synthetic browser only; no payment.");
    return;
  }
  if(process.env.DBC_TEST_PHOTO_FLAG==='true'){
    await until(`!!document.getElementById('co-checkout-photo')`,'Mandatory profile photo control renders');
    await until(`!!document.querySelector('a[href="/checkout/success?session_id=cs_fixture_previous"]')`,'An existing matching payment remains checkable without a photo');
    await browser.evaluate(`window.__checkoutFixtureScenario=null`);
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
    await browser.evaluate(`document.querySelector('a[href="/checkout/success?session_id=cs_fixture_previous"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(300);
    fs.writeFileSync(path.join(output,'checkout-existing-payment-recovery-320.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await browser.evaluate(`document.querySelector('a[href="/checkout/success?session_id=cs_fixture_previous"]').click()`);
    await until(`location.pathname==='/checkout/success'&&new URLSearchParams(location.search).get('session_id')==='cs_fixture_previous'`,'Recovery link navigates to the existing payment status route');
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
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'An unreadable phone photo cannot pass checkout');
    await browser.evaluate(`window.createImageBitmap=window.__originalBitmap`);
    await browser.evaluate(`(()=>{window.createImageBitmap=async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;return window.__originalBitmap(canvas)};const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['fixture'], 'portrait.heic', {type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'A converted selected phone photo allows the next checkout step');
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
    const photoControl = await browser.evaluate(`(()=>{const input=document.getElementById('co-checkout-photo'),box=input.getBoundingClientRect(),button=getComputedStyle(input,'::file-selector-button');input.focus();return {left:box.left,right:box.right,viewport:innerWidth,buttonHeight:parseFloat(button.minHeight),focused:document.activeElement===input}})()`);
    assert(photoControl.left>=0 && photoControl.right<=photoControl.viewport,'Required photo control fits the narrow checkout');
    assert(photoControl.buttonHeight>=44 && photoControl.focused,'Photo chooser has a generous target and remains keyboard focusable');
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
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'Photo, times and agreement allow payment');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`window.__photoStarts.length===1`,'Checkout receives the staged capability');
    assert.equal(await browser.evaluate(`window.__photoBodyTypes[0]`),'image/png','Checkout uploads the converted phone image, not the original HEIC container');
    assert.equal(await browser.evaluate(`window.__photoStarts[0].checkoutPhotoCapability`),'a'.repeat(43));
    assert.equal(await browser.evaluate(`window.__photoEndpoints[0]`),'https://photos.fixture.invalid/checkout-profile-photo');
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'A failed payment attempt can be retried');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`window.__photoStarts.length===2`,'The checkout can retry without a new upload');
    assert.equal(await browser.evaluate(`window.__photoUploads`),1,'An identical retry keeps the same staged photo');
    assert.equal(await browser.evaluate(`window.__photoStarts[1].checkoutPhotoCapability`),'a'.repeat(43));
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'Second failed attempt finishes');
    await browser.evaluate(`(()=>{window.__deferPhoto=true;const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['next'], 'new.png', {type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[data-testid="checkout-pay-button"]').click()})()`);
    await until(`typeof window.__resolvePhoto==='function'`,'Replacement photo upload begins');
    await browser.evaluate(`(()=>{const input=document.getElementById('co-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Changed Renter');input.dispatchEvent(new Event('input',{bubbles:true}));window.__resolvePhoto()})()`);
    await until(`document.body.innerText.includes('Your booking details changed. Please review them and try again.')`,'Changed details stop the stale staged upload');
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
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'Signed delivery quote can be submitted');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    try { await until(`document.querySelector('[data-testid="checkout-delivery-terms"]')?.checked===false`,'A price change during payment submission clears delivery consent'); }
    catch (error) { console.error(await browser.evaluate(`document.body.innerText`)); throw error; }
    assert.equal(await browser.evaluate(`window.__deliveryPayment?.address`),'123 Fixture Street, London, SW1A 1AA','Payment uses the same canonical delivery address as the signed quote');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'A changed delivery price cannot retain the signed payment attempt');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing`});
    await until(`!!document.getElementById('co-checkout-photo')`,'A signed-in account without an owned photo is asked for one');
    assert.equal(await browser.evaluate(`document.getElementById('co-checkout-photo').required`),true,'A renter without an owned profile photo must upload one before continuing');
    assert.match(await browser.evaluate(`document.body.innerText`),/identify you at pickup/i,'Checkout explains why it asks for a photo');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-account-benefits"]')`),false,'Signed-in accounts do not see guest account setup copy');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-profile-photo"]')`),false,'The optional account photo uploader does not duplicate the required checkout upload');
    await browser.evaluate(`(()=>{window.__originalBitmap=window.createImageBitmap;window.createImageBitmap=()=>new Promise(resolve=>window.__finishScopedPhoto=async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;resolve(await window.__originalBitmap(canvas))});const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['phone'],'portrait.heic',{type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);await until(`!!window.__finishScopedPhoto`,'The first account photo conversion is pending');await browser.evaluate(`(()=>{window.__accountOverride={token:'second-account-token',me:{_id:'second-account',email:'second@example.invalid',name:'Second Renter',phone:'+447700900123',address:'London SW1A 1AA',avatarUrl:null,idVerified:false,membershipActive:false},loading:false};const input=document.getElementById('co-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Trigger scope change');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await until(`document.getElementById('co-email').value==='second@example.invalid'`,'The second account is loaded');await browser.evaluate(`window.__finishScopedPhoto();window.createImageBitmap=window.__originalBitmap`);await wait(300);assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'A previous account photo conversion cannot satisfy the new account photo requirement');
    await browser.evaluate(`(()=>{delete window.__finishScopedPhoto;window.createImageBitmap=()=>new Promise(resolve=>window.__finishScopedPhoto=async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;resolve(await window.__originalBitmap(canvas))});const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['phone'],'portrait.heic',{type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);await until(`!!window.__finishScopedPhoto`,'The photo conversion is pending for the second email');await browser.evaluate(`(()=>{const input=document.getElementById('co-email');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'changed@example.invalid');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await browser.evaluate(`window.__finishScopedPhoto();window.createImageBitmap=window.__originalBitmap`);await wait(300);assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'A photo selected for a different email cannot satisfy checkout after the email changes');
    console.log('PASS checkout required photo: actual checkout blocks missing photo and sends a stable staged capability across retries.');return;
  }
  await until(`!!document.querySelector('[data-testid="checkout-pay-button"]')`,'Checkout page renders');await until(`!!document.querySelector('[data-testid="checkout-security-quote-status"]')`,'Security quote loading state renders');const initialSecurity=await browser.evaluate(`document.querySelector('[data-testid="refundable-security"]').innerText`);assert.match(initialSecurity,/Updating price…/i,'Initial security state identifies the pending price');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-security-quote-status"]')?.getAttribute('role')`),'status','Price updates are announced to assistive technology');assert.doesNotMatch(initialSecurity,/QUOTE UPDATING|Calculating security terms/i,'The former security jargon is absent');assert.doesNotMatch(initialSecurity,/£0\.00|Previous refundable deposit|Previous card authorisation/i,'Initial quote does not show misleading zero-valued previous security amounts');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Payment stays disabled while the first security quote loads');await until(`document.querySelector('[data-testid="checkout-due"]')?.textContent.includes('270')`,'Synthetic price quote loads');
  const breakdown = await browser.evaluate(`(() => {
    const row = document.querySelector('[data-testid="checkout-free-cancellation"]');
    const link = row.querySelector('a');
    link.focus();
    return {
      inCalculation: !!row.closest('[data-testid="checkout-calculation"]'),
      directlyBeforeTotal: row.parentElement.lastElementChild === row && !!row.parentElement.nextElementSibling?.querySelector('[data-testid="checkout-due"]'),
      count: document.querySelectorAll('[data-testid="checkout-itemized-subtotal"] > li').length,
      label: [...link.children].map(element => element.innerText).join(' '),
      height: link.getBoundingClientRect().height,
      focusable: document.activeElement === link,
      href: link.getAttribute('href'),
      stockWidget: !!document.querySelector('[data-testid="cart-stock-check"]'),
      glyph: document.querySelector('[data-testid="checkout-money-glyph"]').getAttribute('aria-hidden'),
    };
  })()`);
  assert.deepEqual(breakdown,{inCalculation:true,directlyBeforeTotal:true,count:2,label:'Cancellation protection Free',height:44,focusable:true,href:'/legal/cancellation?version=2026-11-v34',stockWidget:false,glyph:'true'});
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(n=>document.querySelector('[data-testid="checkout-step-heading-'+n+'"]')?.closest('section').hidden)`),[false,true,true],'Checkout starts with details only');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-account-benefits"]')?.textContent`),/we create your account automatically.*verify your email/i,'Checkout clearly explains automatic renter-account creation from the supplied details');
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(n=>document.querySelector('[data-testid="checkout-progress-'+n+'"] [aria-hidden="true"]')?.textContent)`),['1','2','3'],'The checkout progress circles show concise step numbers');
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  const mobileProgressSpacing = await browser.evaluate(`(()=>{
    const progress=document.querySelector('[data-testid="checkout-progress"]').getBoundingClientRect();
    const help=document.querySelector('[data-testid="checkout-gaffer-help"]').getBoundingClientRect();
    const details=document.querySelector('[data-testid="checkout-step-heading-01"]').closest('section').getBoundingClientRect();
    return {gapToHelp:help.top-progress.bottom,gapToDetails:details.top-help.bottom,helpHeight:help.height,helpFits:help.left>=0&&help.right<=innerWidth};
  })()`);
  assert(mobileProgressSpacing.helpFits&&mobileProgressSpacing.helpHeight>=44&&mobileProgressSpacing.gapToHelp>=-1&&mobileProgressSpacing.gapToHelp<=4&&mobileProgressSpacing.gapToDetails>=12&&mobileProgressSpacing.gapToDetails<=24,`The mobile help control fits between progress and Details without crowding or excessive spacing: ${JSON.stringify(mobileProgressSpacing)}`);
  assert.equal(await browser.evaluate(`(()=>{
    const help=document.querySelector('[data-testid="checkout-gaffer-help"]');
    let keepsFocus=false;
    window.addEventListener("dbc:open-gaffer-chat",event=>{keepsFocus=event.detail?.returnFocus===help},{once:true});
    help.focus();
    help.click();
    return keepsFocus;
  })()`),true,'The real checkout help button hands Gaffer its focus-return target');
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(n=>{const button=document.querySelector('[data-testid="checkout-progress-'+n+'"]'),label=button.querySelector('span:last-child'),box=label.getBoundingClientRect();return {name:button.getAttribute('aria-label'),clipped:box.width<=1&&box.height<=1}})`),[{name:'Go to Details',clipped:true},{name:'Go to Fulfilment',clipped:true},{name:'Go to Agreements',clipped:true}],'Mobile progress keeps named keyboard controls without a second visible label row');
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-01"] span:last-child').getBoundingClientRect().width>1`),true,'Desktop progress keeps its visible section labels');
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
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
  await wait(900);
  const detailsNavigation=await browser.evaluate(`(()=>{const back=document.querySelector('[data-testid="checkout-step-back-01"]').getBoundingClientRect(),next=document.querySelector('[data-testid="checkout-step-continue-01"]').getBoundingClientRect();return{back:back.toJSON(),next:next.toJSON(),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
  assert(!detailsNavigation.overflow&&detailsNavigation.back.height>=44&&detailsNavigation.next.height>=44&&detailsNavigation.back.right<=detailsNavigation.next.left&&detailsNavigation.next.right<=320,`Basket and continue actions fit without overlap on mobile: ${JSON.stringify(detailsNavigation)}`);
  await browser.evaluate(`document.querySelector('[data-testid="checkout-step-back-01"]').scrollIntoView({block:'center',behavior:'instant'})`);
  fs.writeFileSync(path.join(output,'checkout-details-navigation-320.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  assert.deepEqual(await browser.evaluate(`(()=>({name:document.querySelector('#co-name').autocomplete,phoneType:document.querySelector('#co-phone').type,phoneAutocomplete:document.querySelector('#co-phone').autocomplete}))()`),{name:'name',phoneType:'tel',phoneAutocomplete:'tel'},'Checkout supports mobile phone keyboards and contact autofill');
  assert.deepEqual(await browser.evaluate(`['co-email','co-name','co-phone','co-billing-address','co-billing-postcode'].map(id=>document.getElementById(id).required)`),[true,true,true,true,true],'Contact, billing address and postcode are required');
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(step=>{const heading=document.querySelector('[data-testid="checkout-step-heading-'+step+'"]');return [heading.tagName,heading.getAttribute('tabindex'),heading.closest('section').getAttribute('aria-labelledby')===heading.id]})`),[['H2','-1',true],['H2','-1',true],['H2','-1',true]],'Each screen is named by a heading that receives navigation focus without adding a redundant tab stop');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-account-benefits"]').textContent`),/chat with us and request changes/i,'Guest checkout explains the account actions available after email verification');
  assert.equal(await browser.evaluate(`document.getElementById('co-phone').placeholder`),'e.g. +44 7700 900123','The phone field shows a clear example rather than a purpose in place of a format');
  assert.deepEqual(await browser.evaluate(`['co-billing-address','co-billing-postcode'].map(id=>document.getElementById(id).autocomplete)`),['billing street-address','billing postal-code'],'Billing and delivery estimates use distinct address autofill contexts');
  for(const width of [320,390]){await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});const sizes=await browser.evaluate(`['co-email','co-name','co-phone','co-billing-address','co-billing-postcode','co-sig'].map(id=>parseFloat(getComputedStyle(document.getElementById(id)).fontSize))`);assert(sizes.every(size=>size>=16),`Mobile checkout text fields avoid automatic focus zoom at ${width}px: ${sizes}`);const help=await browser.evaluate(`(()=>{const node=document.querySelector('[data-testid="checkout-billing-help"]'),style=getComputedStyle(node),box=node.getBoundingClientRect();return {size:parseFloat(style.fontSize),color:style.color,left:box.left,right:box.right}})()`);assert(help.size>=12&&help.left>=0&&help.right<=width&&help.color.includes('0.7'),`Billing guidance stays readable and contained at ${width}px: ${JSON.stringify(help)}`)}
  for(const width of [320,390,768,1440]){
   await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<768});
   await wait(100);
   const heading=await browser.evaluate(`(()=>{const button=document.querySelector('[data-testid="checkout-step-heading-01"]').closest('header'),label=button.querySelector('div.min-w-0'),glyph=button.querySelector('[data-testid="checkout-step-glyph-01"]');const b=button.getBoundingClientRect(),l=label.getBoundingClientRect(),g=glyph.getBoundingClientRect();return {viewport:innerWidth,pageWidth:document.documentElement.scrollWidth,buttonLeft:b.left,buttonRight:b.right,labelLeft:l.left,labelRight:l.right,glyphLeft:g.left,glyphRight:g.right,labelWidth:l.width,glyphWidth:g.width}})()`);
   assert(heading.pageWidth<=width&&heading.buttonLeft>=-1&&heading.buttonRight<=width+1&&heading.labelWidth>0&&heading.glyphWidth>0&&heading.labelLeft>=heading.buttonLeft-1&&heading.labelRight<=heading.glyphLeft+1&&heading.glyphRight<=width+1,`Checkout heading and glyph stay separate and within ${width}px: ${JSON.stringify(heading)}`);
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
  await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'Completed details enable continuation');
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-billing-address','12 Example Street, Berlin'],['co-billing-postcode','10115']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'A non-UK billing postal code does not block collection');
  assert.equal(await browser.evaluate(`!!document.getElementById('co-delivery-preview-heading')`),false,'A non-UK billing code does not show a delivery quote on details');
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-billing-address','1 High St'],['co-billing-postcode','SW1A 1AA']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'A short street address and separate postcode complete the billing address');
  await browser.evaluate(`(()=>{const original=window.__action;window.__action=ref=>ref==='sync.refreshCartStock'?async args=>({checkedAt:Date.now(),lines:args.items.map(()=>({ok:true}))}):original(ref);document.querySelector('[data-testid="checkout-step-continue-01"]').click()})()`);
  await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'Delivery prices load automatically on fulfilment');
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
    await wait(100);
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
  assert.doesNotMatch(await browser.evaluate(`document.getElementById('co-delivery-postcode-help').innerText`),/enter a postcode/i,'A prefilled valid delivery postcode does not repeat the empty-field prompt');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]')?.getAttribute('aria-pressed')`),'true','Pickup remains selected by default');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]')?.getAttribute('aria-pressed')`),'false','Delivery stays optional until selected');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-optional-label"]')?.textContent.trim()`),'Optional delivery estimates','Both estimates are explicitly presented as an optional upsell');
  assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('[data-testid="checkout-delivery-auto-preview"] button')].map(button=>button.querySelector('span')?.textContent.trim())`),['One-way delivery','Delivery + collection'],'Both one-way and round-trip estimates remain visible');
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
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-item-thumbnail"] img').length`),2,'Checkout shows a separate photo for every selected listing');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-item-thumbnail"] img')?.getAttribute('src')`),'https://pub-761e4d18b3b84542809dddc11936a8df.r2.dev/listings/1011153/0.jpg','The checkout thumbnail keeps the real catalogue image URL');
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
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-checkout-item-times] [role="combobox"]').length`),2,'A shared checkout schedule shows one pickup and one return control for the whole kit');assert.equal(await browser.evaluate(`document.querySelector('input[type="checkbox"]')?.checked`),true,'Checkout defaults to one shared time for the full kit');await until(`document.querySelector('[data-checkout-item-times] > button')?.getAttribute('aria-expanded')==='true'`,'Checkout expands the first missing pickup/return time row');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Payment is gated until details, item times, terms and signature are complete');assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').innerText`),/no security deposit or card hold/i,'Saved-card terms are disclosed in the agreement only');assert.match(await browser.evaluate(`document.querySelector('[data-testid="saved-card-consent-text"]').innerText`),/No funds are held upfront/,'Signature consent states that no funds are held');assert.match(await browser.evaluate(`document.querySelector('[data-testid="claim-consent-details"]').textContent`),/Before one card attempt, we send a final itemised invoice.*description, calculation and evidence/i,'The expandable disclosure states the evidence and notice sequence');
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
  for(const width of [320,390,1440]){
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
  await browser.evaluate(`document.querySelector('[data-checkout-item-times] [role="combobox"]').click()`);
  await until(`!!document.querySelector('[role="listbox"]')`,'The shared time picker opens');
  await browser.evaluate(`Array.from(document.querySelectorAll('[role="option"]')).find(option=>option.textContent.trim()==='10:00')?.click()`);
  await until(`window.__cartLines.every(line=>line.pickupTime==='10:00')`,'Explicit shared selection updates both item times');
  await until(`!document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`,'Valid shared times enable the next step');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').closest('li').hasAttribute('data-complete')`),false,'A future step is not shown as completed while reviewing details');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-02"] [aria-hidden="true"]').textContent`),'2','Future fulfilment keeps its step number');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click()`);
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
  assert.match(await browser.evaluate(`document.getElementById('checkout-step-guidance-03')?.textContent??''`),/agreement to the rental terms[\s\S]*full name as a signature/i,'The agreement screen explains both missing consent and signature');
  await browser.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
  assert.match(await browser.evaluate(`document.getElementById('checkout-step-guidance-03')?.textContent??''`),/full name as a signature/i,'Accepting the terms leaves only the signature instruction');
  assert.doesNotMatch(await browser.evaluate(`document.getElementById('checkout-step-guidance-03')?.textContent??''`),/agreement to the rental terms/i,'Accepted terms are no longer reported as missing');
  for(const width of [320,390,1280]){
   await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<768});
   await browser.evaluate(`(()=>{const input=document.getElementById('co-sig');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
   await until(`!!document.getElementById('checkout-step-guidance-03')`,'Signature guidance appears when the field is empty');
   await browser.evaluate(`document.getElementById('checkout-step-guidance-03').scrollIntoView({block:'center',behavior:'instant'})`);
   assert.equal(await browser.evaluate(`(()=>{const guidance=document.getElementById('checkout-step-guidance-03');const pay=document.querySelector('[data-testid="checkout-pay-button"]');const g=guidance.getBoundingClientRect();const p=pay.getBoundingClientRect();return pay.disabled&&pay.getAttribute('aria-describedby')===guidance.id&&g.bottom<=p.top&&g.top>=0&&p.bottom<=innerHeight})()`),true,`Disabled Pay and its guidance are visible without overlap at ${width}px`);
   fs.writeFileSync(path.join(output,`checkout-agreement-guidance-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
   await browser.evaluate(`(()=>{const input=document.getElementById('co-sig');input.focus();input.scrollIntoView({block:'center',behavior:'instant'})})()`);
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
   if (width < 768) {
    const paymentNavigation = await browser.evaluate(`(() => {
      const shown = selector => [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length);
      const back = shown('button').filter(button => button.textContent.trim() === 'Back to fulfilment');
      const pay = shown('[data-testid="checkout-pay-button"]');
      const backRect = back[0]?.getBoundingClientRect();
      const payRect = pay[0]?.getBoundingClientRect();
      const summaryBottom = document.querySelector('[data-testid="checkout-calculation"]').getBoundingClientRect().bottom;
      return {
        back:back.length, pay:pay.length, backTop:backRect?.top, payTop:payRect?.top,
        backWidth:backRect?.width, backHeight:backRect?.height, payWidth:payRect?.width, payHeight:payRect?.height,
        backRight:backRect?.right, payLeft:payRect?.left, payRight:payRect?.right, summaryBottom,
      };
    })()`);
    assert(paymentNavigation.back === 1 && paymentNavigation.pay === 1 &&
      paymentNavigation.backTop >= paymentNavigation.summaryBottom && Math.abs(paymentNavigation.backTop - paymentNavigation.payTop) < 1 &&
      paymentNavigation.backWidth >= 44 && paymentNavigation.backHeight >= 44 &&
      paymentNavigation.payWidth >= 44 && paymentNavigation.payHeight >= 44 &&
      paymentNavigation.backRight <= paymentNavigation.payLeft && paymentNavigation.payRight <= width,
      `Back and Pay are separate touch targets on one row after the order summary at ${width}px: ${JSON.stringify(paymentNavigation)}`);
    const starts = await browser.evaluate(`window.__actions.filter(call=>call.ref==='checkout.start').length`);
    await browser.evaluate(`(() => {
      const back = [...document.querySelectorAll('button')].find(button => button.getClientRects().length && button.textContent.trim() === 'Back to fulfilment');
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
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-more-agreements"]')?.open`),false,'Secondary agreements start grouped');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-more-agreements"] summary').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-more-agreements"]').open`),true,'Every additional agreement is available on request');
  const documents=await browser.evaluate(`(()=>[...document.querySelectorAll('nav[aria-label="Rental agreements"] a')].map(link=>({height:link.getBoundingClientRect().height,href:link.getAttribute('href'),rel:link.rel})))()`);
  assert.equal(documents.length,9,'The complete current agreement list remains available');
  assert(documents.every(link=>link.height>=43.99&&link.href.startsWith('/legal/')&&link.href.includes('version=')&&link.rel.includes('noopener')),`Versioned agreement links stay accessible and easy to tap: ${JSON.stringify(documents)}`);
  await browser.evaluate(`document.querySelector('[data-testid="checkout-more-agreements"] summary').click()`);
await browser.evaluate(`document.querySelector('[data-testid="saved-card-consent-text"]')?.scrollIntoView({block:'center',behavior:'instant'})`);await wait(1600);assert.match(await browser.evaluate(`document.querySelector('[data-testid="saved-card-consent-text"]').innerText`),/No funds are held/,'Visible agreement repeats that saved-card setup does not hold funds');const agreementLayout=await browser.evaluate(`(()=>{const els=[...document.querySelectorAll('[data-testid="saved-card-consent-text"], [data-testid="checkout-pay-button"]')],rs=els.map(e=>e.getBoundingClientRect());return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,boxes:rs.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom}))}})()`);assert.equal(agreementLayout.scrollWidth<=320,true,`Agreement/payment area has no horizontal overflow at 320px: ${JSON.stringify(agreementLayout)}`);assert(agreementLayout.boxes.every(r=>r.width===0||(r.left>=-1&&r.right<=321)),`Agreement and payment controls remain within 320px: ${JSON.stringify(agreementLayout)}`);shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-320-agreements.png'),Buffer.from(shot.data,'base64'));await browser.evaluate(`document.querySelector('[data-testid="claim-consent-details"] summary')?.click()`);await until(`document.querySelector('[data-testid="claim-consent-details"]')?.open`,'Claim consent details open');const consentDetails=await browser.evaluate(`document.querySelector('[data-testid="claim-consent-details"]').innerText`);assert.match(consentDetails,/Before one card attempt, we send a final itemised invoice.*description, calculation and evidence/i,'Expanded checkout consent requires an itemised, evidenced invoice before the one allowed payment attempt');const expandedConsent=await browser.evaluate(`(()=>{const r=document.querySelector('[data-testid="claim-consent-details"]').getBoundingClientRect();return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,left:r.left,right:r.right,bottom:r.bottom}})()`);assert(expandedConsent.scrollWidth<=320&&expandedConsent.left>=-1&&expandedConsent.right<=321,`Expanded consent stays within a phone viewport: ${JSON.stringify(expandedConsent)}`);shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-320-claim-details.png'),Buffer.from(shot.data,'base64'));await browser.evaluate(`document.querySelector('[data-testid="claim-consent-details"] summary')?.click()`);
  await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]')?.scrollIntoView({block:'center',behavior:'instant'})`);await wait(50);const summaryText=await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').innerText`);assert.match(summaryText,/ORDER SUMMARY[\s\S]*Sony FX3 cinema camera[\s\S]*Total due[\s\S]*270/i,'Visible mobile summary keeps rental, total and payment action together: '+summaryText);assert.doesNotMatch(summaryText,/No security deposit or card hold|Credit pays the eligible balance/,'Summary omits duplicate credit and card disclosures');assert.doesNotMatch(summaryText,/Future-claim limit|claim is handled|itemised invoice and evidence before a claim/i,'The order summary avoids repeating detailed claim terms');assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="claim-consent-details"]')`),true,'Detailed claim safeguards remain available in the signed consent');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Payment stays disabled until required details and consent are complete');const payLayout=await browser.evaluate(`(()=>{const els=[...document.querySelectorAll('[data-testid="checkout-summary"], [data-testid="checkout-due"], [data-testid="checkout-pay-button"]')],rs=els.map(e=>e.getBoundingClientRect());return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,boxes:rs.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom}))}})()`);assert.equal(payLayout.scrollWidth<=320,true,`Summary and pay control fit at 320px: ${JSON.stringify(payLayout)}`);assert(payLayout.boxes.every(r=>r.width===0||(r.left>=-1&&r.right<=321)),`Summary and payment control stay within 320px: ${JSON.stringify(payLayout)}`);shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-320-payment-summary.png'),Buffer.from(shot.data,'base64'));
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click()`);
  await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]')?.click()`);await wait(80);assert.deepEqual(await browser.evaluate(`['co-delivery-address'].map(id=>document.getElementById(id).autocomplete)`),['shipping street-address'],'The delivery address remains in the shipping autofill context');assert.deepEqual(await browser.evaluate(`(()=>{const input=document.getElementById('co-delivery-postcode');return {prefilled:input.value.replaceAll(' ','').toUpperCase()===document.getElementById('co-billing-postcode').value.replaceAll(' ','').toUpperCase(),autocomplete:input.autocomplete,role:input.getAttribute('role')}})()`),{prefilled:true,autocomplete:'shipping postal-code',role:'combobox'},'Fulfilment prefills an editable delivery postcode from Details');await until(`document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.legs==='round_trip'`,'The selected delivery uses the quote from Details');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Delivery remains blocked until address and delivery terms are accepted');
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
  await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown'});
  await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter'});
  await until(`document.getElementById('co-delivery-postcode').value==='SW1A 1AA'&&!document.getElementById('co-delivery-postcode-options')`,'Keyboard selection fills and closes postcode suggestions');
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
  assert.match(await browser.evaluate(`document.getElementById('co-delivery-address-help')?.textContent`),/postcode matches/i);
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
      if(postcode==='SW1A 1AA'&&window.__addressLookups.filter(value=>value===postcode).length===1) return Promise.resolve(new Response(null,{status:503}));
      return Promise.resolve(new Response(JSON.stringify({addresses:[${JSON.stringify(fixtureAddress)}],provider:postcode==='SE1 1AA'?'addressconnect':'openstreetmap'})));
    };
  })()`);
  await fillDeliveryPostcode('SW1A');
  await wait(550);
  assert.deepEqual(await browser.evaluate('window.__addressLookups'),[],'An incomplete postcode does not call the address route');
  await fillDeliveryPostcode('SE1 1AA');
  await fillDeliveryPostcode('E1 1AA');
  await until(`typeof window.__resolveOldAddressLookup==='function'`,'A complete postcode automatically starts the address lookup');
  assert.deepEqual(await browser.evaluate('window.__addressLookups'),['E1 1AA'],'Typing through another postcode only queries the settled value');
  await fillDeliveryPostcode('sw1a1aa');
  await until(`window.__oldLookupAborted&&document.body.innerText.includes('Address lookup is unavailable')`,'Editing aborts an in-flight lookup and a provider failure leaves manual entry available');
  await fillDeliveryPostcode('SW1A 1AA');
  await wait(550);
  assert.deepEqual(await browser.evaluate('window.__addressLookups'),['E1 1AA','SW1A 1AA'],'Formatting changes and provider errors do not automatically retry the same postcode');
  await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry address lookup').click()`);
  await until(`document.getElementById('co-delivery-address-choice')?.options.length===2`,'The address list shows a response for the quoted postcode');
  await browser.evaluate('window.__resolveOldAddressLookup()');
  await wait(100);
  assert.deepEqual(await browser.evaluate(`[...document.getElementById('co-delivery-address-choice').options].map(option=>option.value)`),['',fixtureAddress],'Late results cannot overwrite suggestions for the current postcode');
  assert.deepEqual(await browser.evaluate('window.__addressLookups'),['E1 1AA','SW1A 1AA','SW1A 1AA'],'Explicit retry looks up the current postcode once');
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
  assert.equal(await browser.evaluate(`Boolean(document.querySelector('[role="group"][aria-label="Delivery option"]').compareDocumentPosition(document.getElementById('co-delivery-postcode')) & Node.DOCUMENT_POSITION_FOLLOWING)`),true,'Choose one-way or round-trip before reviewing the address fields');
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
   assert(width<640?choices.both.top>=choices.one.bottom:Math.abs(choices.one.top-choices.both.top)<1,`Delivery options are stacked on phones and side by side on desktop: ${JSON.stringify(choices)}`);
   const optionText=await browser.evaluate(`(()=>[...document.querySelectorAll('[data-testid^="delivery-legs-"]')].map(button=>{const content=button.lastElementChild,label=content.firstElementChild,title=label.firstElementChild,detail=label.lastElementChild,price=content.querySelector('strong'),labelBox=label.getBoundingClientRect(),priceBox=price?.getBoundingClientRect(),buttonBox=button.getBoundingClientRect();return{titleSize:parseFloat(getComputedStyle(title).fontSize),detailSize:parseFloat(getComputedStyle(detail).fontSize),contained:labelBox.left>=buttonBox.left&&labelBox.right<=buttonBox.right&&labelBox.bottom<=buttonBox.bottom,priceSeparate:!priceBox||priceBox.left>=labelBox.right||priceBox.top>=labelBox.bottom}}))()`);
   assert(optionText.every(option=>option.titleSize>=15&&option.detailSize>=13&&option.contained&&option.priceSeparate),`Delivery option text is readable and stays clear of its price at ${width}px: ${JSON.stringify(optionText)}`);
   assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="cart-duration-control"] [role="alert"]').length`),0,'An unavailable automatic optional offer does not suggest the existing booking failed');
   const panel=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:box.x,y:box.y,width:box.width,height:box.height,scale:1}});fs.writeFileSync(path.join(output,`checkout-fulfilment-panel-${width}.png`),Buffer.from(panel.data,'base64'));
  }
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-profile-photo-after-account"]')`),false,'The obsolete optional account-photo flow is absent');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing`});await until(`!!document.querySelector('[data-testid="checkout-profile-photo"] input[type="file"]')`,'An authenticated renter sees the optional profile-photo control');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-profile-photo"] input[type="file"]').accept`),'image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,.heic,.heif,.avif','Checkout uses the private account photo uploader and its supported image file types');assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-profile-photo"]').innerText`),/identify you at pickup/i,'Checkout shows the purpose beside the photo field');
  for(const width of [320,390,768,1440]){await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});await wait(100);const photoLayout=await browser.evaluate(`(()=>{const section=document.querySelector('[data-testid="checkout-profile-photo"]'),row=section?.querySelector('.flex.items-center.gap-4'),r=row?.getBoundingClientRect();return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,left:r?.left,right:r?.right}})()`);assert(photoLayout.width===width&&photoLayout.scrollWidth<=width&&photoLayout.left>=-1&&photoLayout.right<=width+1,`Authenticated photo control fits without horizontal overflow at ${width}px: ${JSON.stringify(photoLayout)}`);await browser.evaluate(`document.querySelector('[data-testid="checkout-profile-photo"]')?.scrollIntoView({block:'center',behavior:'instant'})`);shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,`checkout-profile-photo-${width}.png`),Buffer.from(shot.data,'base64'))}
  const currency=value=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(Number(value)||0);
  for(const scenario of ['same-day','tomorrow'])for(const width of [320,1440]){
   await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
   await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?scenario=${scenario}`});
   await until(`!!document.querySelector('[data-testid="checkout-summary"]')`,'Scenario checkout page renders');await until(`!!window.__serverQuote&&document.querySelector('[data-testid="checkout-due"]')?.innerText.includes(${JSON.stringify(currency(scenario==='same-day'?110:100))})`,'Checkout displays the server quote total');
   assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-itemized-subtotal"] > li').length`),1,'A one-item basket includes the listing in the subtotal');
   const checkoutDisclosure=await browser.evaluate(`(()=>{const summary=document.querySelector('[data-testid="checkout-summary"]'),fee=[...summary.querySelectorAll('*')].find(node=>node.children.length===0&&node.textContent.includes('Same-day booking fee'));return{summary:summary.innerText,fee:fee?.parentElement?.innerText??'',quote:window.__serverQuote,width:innerWidth,scrollWidth:document.documentElement.scrollWidth}})()`);
   assert.equal(checkoutDisclosure.width,width);assert.equal(checkoutDisclosure.quote.sameDayFee,scenario==='same-day'?10:0,`${scenario} fee is from the authoritative quote handler`);assert.equal(checkoutDisclosure.quote.combinedTotalDue,scenario==='same-day'?110:100,`${scenario} total is from the authoritative quote handler`);assert.doesNotMatch(checkoutDisclosure.summary,/QUOTE UPDATING|Security terms are updating/,'Fixture resolves its authoritative security quote instead of showing a stale calculating state');assert.equal(await browser.evaluate(`(()=>{const guarantee=document.querySelector('[data-testid="checkout-free-cancellation"]');return guarantee.parentElement.matches('[data-testid="checkout-calculation"]')&&guarantee.parentElement.lastElementChild===guarantee&&!!guarantee.parentElement.nextElementSibling?.querySelector('[data-testid="checkout-due"]')})()`),true,'Cancellation protection is a line in the price calculation on mobile and desktop');
   if(scenario==='same-day'){assert.match(checkoutDisclosure.summary,/Same-day booking fee \(10%\)/,'Checkout clearly labels the fee');assert(checkoutDisclosure.fee.includes(currency(checkoutDisclosure.quote.sameDayFee)),'Checkout fee amount matches the server quote');assert(checkoutDisclosure.summary.includes(currency(checkoutDisclosure.quote.combinedTotalDue)),'Checkout total includes the fee exactly once')}else assert.doesNotMatch(checkoutDisclosure.summary,/Same-day booking fee/,'Tomorrow checkout does not show the fee');
   assert(checkoutDisclosure.scrollWidth<=width,`Checkout has no horizontal overflow at ${width}px`);await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);const summaryClip=await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="checkout-summary"]'),fee=[...card.querySelectorAll('*')].find(node=>node.children.length===0&&node.textContent.includes('Same-day booking fee')),total=document.querySelector('[data-testid="checkout-due"]'),r=card.getBoundingClientRect(),f=fee?.parentElement?.getBoundingClientRect(),t=total?.getBoundingClientRect();return{x:Math.max(0,Math.floor(r.left+scrollX)),y:Math.max(0,Math.floor(r.top+scrollY)),width:Math.ceil(r.width),height:Math.ceil(r.height),feeVisible:!fee||!!f&&f.top>=r.top&&f.bottom<=r.bottom,totalVisible:!!t&&t.top>=r.top&&t.bottom<=r.bottom}})()`);assert(summaryClip.feeVisible&&summaryClip.totalVisible,'Focused checkout summary clip contains both its same-day fee and total');const checkoutShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:summaryClip.x,y:summaryClip.y,width:summaryClip.width,height:summaryClip.height,scale:1}});fs.writeFileSync(path.join(output,`checkout-same-day-fee-${scenario}-${width}.png`),Buffer.from(checkoutShot.data,'base64'));
   await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/cart?scenario=${scenario}`});try{await until(`!!document.querySelector('aside[aria-hidden="false"]')`,'Open renter basket drawer renders')}catch(error){throw Error(`${error.message}: ${await browser.evaluate('document.body.innerText')}`)}await wait(600);const cartDisclosure=await browser.evaluate(`(()=>({text:document.body.innerText,quote:window.__basketQuote,width:innerWidth,scrollWidth:document.documentElement.scrollWidth}))()`);assert.equal(cartDisclosure.quote.sameDayFee,scenario==='same-day'?10:0,`${scenario} basket carries the authoritative server quote`);assert(cartDisclosure.text.includes('Short-notice rental fixture'),'Basket item remains visible above its quote');assert.equal(await browser.evaluate(`(()=>{const protection=document.querySelector('[data-testid="basket-drawer-free-cancellation"]');return protection?.nextElementSibling?.textContent.includes('Estimated basket total')&&protection.querySelector('a')?.getAttribute('href')==='/legal/cancellation?version=2026-11-v34'})()`),true,'Basket drawer places the terms as the final line directly above its estimated total');if(scenario==='same-day'){assert.match(cartDisclosure.text,/Same-day booking fee/,'Basket drawer clearly labels the fee');assert(cartDisclosure.text.includes(currency(cartDisclosure.quote.sameDayFee)),'Basket fee amount matches the quote');assert(cartDisclosure.text.includes(currency(cartDisclosure.quote.combinedTotalDue)),'Basket total includes the fee exactly once')}else assert.doesNotMatch(cartDisclosure.text,/Same-day booking fee/,'Tomorrow basket does not show a fee');assert(cartDisclosure.scrollWidth<=width,`Basket drawer has no horizontal overflow at ${width}px`);const cartShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,`cart-same-day-fee-${scenario}-${width}.png`),Buffer.from(cartShot.data,'base64'));
  }
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?unavailable=1`});
  await until(`document.querySelectorAll('[data-testid="replacement-group"]').length===2`,'Each unavailable listing gets a replacement panel');
  assert.deepEqual(await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="replacement-group"]'),node=>node.textContent)`),['Sony FX3 cinema camera','Sony 24–70mm cinema lens'],'Distinct unavailable items each expose their alternatives');
  assert.match(await browser.evaluate(`document.body.innerText`),/Any replacement suggestions appear directly under the affected item above\. Your other basket items stay in place\./i,'Checkout points renters to item-specific replacement suggestions without rebuilding the basket');
  assert.doesNotMatch(await browser.evaluate(`document.body.innerText`),/Review your basket and switch to an available alternative/i,'Checkout does not require a separate basket visit to replace unavailable items');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Unavailable items remain blocked from checkout');
  assert.equal(await browser.evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,'Multiple replacement panels fit the mobile viewport');
  await browser.evaluate(`document.querySelector('#checkout-unavailable-alternatives').scrollIntoView({block:'center',behavior:'instant'})`);
  const replacementShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-multiple-unavailable-320.png'),Buffer.from(replacementShot.data,'base64'));
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-email','renter@example.invalid'],['co-name','Test Renter'],['co-phone','07123456789'],['co-billing-address','10 Downing Street, London'],['co-billing-postcode','SW1A 2AA']]){const input=document.getElementById(id),prototype=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'Valid details allow the renter to review unavailable items');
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
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&benefit=1`});await until(`!!document.querySelector('[data-testid="checkout-step-continue-01"]')&&!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'Member checkout details are ready');await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'Member sees delivery estimates');await browser.evaluate(`(()=>{const input=document.querySelector('#co-billing-postcode');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'SW1A 2AA');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£5.00')`,'Member benefit preview follows the updated postcode');await wait(1000);assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]').innerText`),/£5\.00[\s\S]*£10\.00/,'an older member preview cannot overwrite a newer postcode');
  await browser.evaluate(`(()=>{const input=document.querySelector('#co-billing-postcode');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'SW1A 1AA');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(500);await browser.evaluate(`(()=>{window.__accountOverride={token:'fixture-account-token',me:{_id:'fixture-account',email:'renter@example.invalid',name:'Checkout Renter',phone:'+447700900123',address:'London SW1A 1AA',membershipTier:'pro',membershipActive:true},loading:false};const input=document.querySelector('#co-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Checkout Renter Updated');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£3.00')`,'Changed membership obtains a fresh estimate');await wait(1000);assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]').innerText`),/£3\.00[\s\S]*£6\.00/,'the prior membership result cannot overwrite the newer estimate');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"] button').click()`);
  await until(`document.querySelector('[data-testid="delivery-legs-one_way"]')?.innerText.includes('£3.00') && document.querySelector('[data-testid="delivery-legs-round_trip"]')?.innerText.includes('£6.00')`,'Delivery choices reflect the current member estimate');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-one_way"]').innerText`),/Your estimate|Estimate before item times/,'Personalised delivery is labelled as an estimate without promising a discount');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&benefit=1&zero=1`});
  await until(`!!document.querySelector('[data-testid="checkout-step-continue-01"]')&&!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'Free delivery fixture loads');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
  await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£0.00')`,'Zero-value personalised estimate loads');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"] button').click()`);
  await until(`document.querySelector('[data-testid="delivery-legs-one_way"]')?.innerText.includes('£0.00') && document.querySelector('[data-testid="delivery-legs-round_trip"]')?.innerText.includes('£0.00')`,'Both delivery choices retain a zero-value estimate');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&timed-delivery`});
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
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?paused`});
  await until(`!!document.querySelector('[data-testid="checkout-summary"]')&&document.querySelector('[data-testid="checkout-due"]')?.textContent==='Checkout paused'`,'Paused checkout displays an honest non-calculating total state');
  await wait(400);
  assert.equal(await browser.evaluate(`window.__basketPriceEnabled`),false,'Paused checkout disables the membership preview quote hook');
  assert.equal(await browser.evaluate(`window.__actions.some(action=>action.ref==='checkout.priceQuote')`),false,'Paused checkout does not request an authoritative price quote');
  assert.equal(await browser.evaluate(`document.body.innerText.includes('Calculating…')`),false,'Paused checkout does not leave renters waiting on an impossible total');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-security-quote-status"]')?.innerText`),'Checkout paused','A paused checkout shows a concise status');
  console.log('PASS synthetic checkout browser: checkout displays authoritative pricing when enabled, and makes no price quote calls while paused.');console.log(`Screenshots: ${output}`);
 }finally{if(browser){browser.close();await fetch(`${process.env.DBC_CDP_URL||'http://localhost:9224'}/json/close/${browser.tabId}`).catch(()=>{})}await new Promise(resolve=>server.close(resolve));if(chrome.exitCode===null&&chrome.signalCode===null){const done=new Promise(resolve=>{if(chrome.exitCode!==null||chrome.signalCode!==null)return resolve();chrome.once('close',resolve)});if(chrome.exitCode===null&&chrome.signalCode===null)chrome.kill();await Promise.race([done,wait(3000)])}await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error.stack);process.exitCode=1});
