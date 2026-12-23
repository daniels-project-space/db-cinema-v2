const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const esbuild = require("esbuild");
const sharp = require("sharp");

const membershipSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", membershipSource.slice(0, membershipSource.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const root = path.resolve(__dirname, "..");
const items = [
  { key: "synthetic-camera", listingId: "12345678901234567890123456789012", slug: "sony-fx3-camera", title: "Sony FX3 cinema camera", heroImage: "/fixtures/listings/missing-camera.webp", imageSources: ["/fixtures/listings/sony-fx3.webp"], start: "2030-11-06", end: "2030-11-07", days: 2, perDay: 100, total: 200, deposit: 50 },
  { key: "synthetic-lens", listingId: "23456789012345678901234567890123", slug: "sony-24-70-lens", title: "Sony 24–70mm f/2.8 G Master lens", heroImage: "/fixtures/listings/sony-24-70.webp", imageSources: ["/fixtures/listings/sony-24-70.webp"], start: "2030-11-06", end: "2030-11-07", days: 2, perDay: 35, total: 70, deposit: 0 },
];
const modules = {
  "@/components/icons": `export const IconCheck=()=> <span aria-hidden="true">✓</span>;export const IconX=()=> <span aria-hidden="true">×</span>;export const IconArrowRight=()=> <span aria-hidden="true">→</span>;export const IconLock=()=> <span aria-hidden="true">▣</span>;`,
  "@/components/SiteHeader": `export function SiteHeader(){return <header className="border-b border-white/10 bg-black px-4 py-3 text-sm">DB CINEMA <span className="ml-2 text-white/45">/ Basket</span></header>}`,
  "@/components/GearLoopBanner": `export function GearLoopBanner({lead,accent,sub}){return <section className="mx-auto max-w-5xl px-4 py-6"><p className="text-xs uppercase tracking-widest text-amber-300">Your kit</p><h1 className="font-display text-3xl">{lead} <span className="text-amber-300">{accent}</span></h1><p className="mt-2 text-sm text-white/55">{sub}</p></section>}`,
  "@/components/cart/CheckoutStatus": `import{useEffect,useState}from'react';export function useCheckoutStatus(){const[enabled,setEnabled]=useState(true);useEffect(()=>{const pause=()=>setEnabled(false);window.addEventListener('fixture:pause',pause);return()=>window.removeEventListener('fixture:pause',pause)},[]);return{enabled,loading:false,cancellationProtection:true,cancellationPolicyVersion:'fixture-v1'}};export function CancellationProtectionSummary({enabled,version,testId}){return enabled?<p data-testid={testId} className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-300/15 bg-sky-300/[.045] px-3 py-2 text-xs"><a href={'/legal/cancellation?version='+version} className="inline-flex min-h-11 items-center gap-1 font-medium text-sky-300 underline decoration-sky-300/50 underline-offset-4">Cancellation protection <strong className="font-semibold">Free</strong></a></p>:null};export function CheckoutPauseNotice({retry}){return retry?<button type="button" onClick={retry}>Retry checkout status</button>:null}`,
  "@/components/cart/ReplacementSets": `export function ReplacementSets({item,onSourceRecovered}){return <div data-fixture-replacement-key={item.key}>Replacement choices{location.search.includes("quote-retired")&&<button type="button" onClick={onSourceRecovered}>Restore original stock</button>}</div>}`,
  "@/components/cart/useCartStockCheck": `import{useEffect,useState}from'react';export function useCartStockCheck(items){const[shortage,setShortage]=useState(false);useEffect(()=>{window.__setFixtureShortage=setShortage},[]);const mode=new URLSearchParams(location.search).get('stock');const availability=Object.fromEntries(items.map((i,index)=>[i.listingId,mode==='unknown'||mode==='marketing-stale'?{ok:null,available:0,demanded:1,stockStatus:'refresh_required'}:mode==='unavailable'||mode==='mixed'||mode==='marketing-unavailable'||(mode==='marketing'&&index===0)?{ok:false,available:0,demanded:1}:{ok:true,available:1,demanded:1}]));const lineAvailability=items.map((i,index)=>shortage?{ok:false,available:0,demanded:1}:mode==='repeat-shortage'?{ok:index===0,available:1,demanded:2}:mode==='repeat-blocked'?{ok:false,available:0,demanded:2}:mode==='mixed'&&index===1?{ok:true,available:1,demanded:1}:availability[i.listingId]);return{ready:mode!=='unknown'&&mode!=='marketing-stale',checking:false,error:mode==='unknown'||mode==='marketing-stale',needsTimes:mode?false:items.some(i=>!i.pickupTime||!i.returnTime),missingTimeItems:items.filter(i=>!i.pickupTime||!i.returnTime),invalidTimeOrder:false,availability,lineAvailability,unavailableItems:[],recheck:async()=>{if(mode==='checkout-race')await new Promise(resolve=>window.__releaseCheckoutStock=resolve);return{availability,lines:lineAvailability}}}}`,
  "@/components/plans/CartPlanning": `export function CartPlanning(){return null}`,
  "@/components/cart/KitCompatibility": `export function KitCompatibility(){return null}`,
  "@/components/cart/usePromo": `export function usePromo(){return{draft:"",setDraft(){},applied:null,error:null,apply:async()=>{},clear(){}}}`,
  "@/components/Recommendations": `export function Recommendations(){return null}`,
  "@/components/cart/useBasketPrice": `import {useState} from 'react';export function useBasketPrice(){const [rechecked,setRechecked]=useState(false);const paused=location.search.includes('quote-paused')&&!rechecked;const lines=window.__cartLines||${JSON.stringify(items)};const retired=new URLSearchParams(location.search).get('stock')==='quote-retired'&&!rechecked;return{loading:false,refreshUnavailablePrice:retired?()=>setRechecked(true):undefined,unavailableListingIndices:retired?[0]:[],error:paused?'Checkout is temporarily paused because we can’t confirm equipment availability. Your basket is saved and unchanged.':retired?'One item can no longer be rented.':null,retry:paused?()=>setRechecked(true):undefined,quote:retired||paused?null:{items:lines,combinedTotalDue:lines.reduce((sum,item)=>sum+item.total,0),depositAmount:0,totalReduction:0,creditApplied:0,earnedCreditApplied:0,refundCreditApplied:0,membershipCreditApplied:0,quotedDeliveryFee:0},recommendations:location.search.includes('membership-visual')?[{tier:'plus',netSaving:6.90}]:[]}}`,
  "@/lib/pricing": `export function formatGbp(value){return new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(Number(value)||0)};export function formatRate(value){return new Intl.NumberFormat('en-GB',{maximumFractionDigits:0}).format(Number(value)||0)};export function quote(pricing,days){const daily=Number(pricing?.daily)||0,total=daily*days;return{total,perDay:total/days,tier:{label:days+' days'},saved:0,discountPercent:0,days,ladder:[1,3,7].map(days=>({days,label:days+' days',total:daily*days}))}}`,
  "@/components/cart/CartProvider": `import React from 'react';const params=new URLSearchParams(location.search);const mode=params.get('stock');let lines=['marketing-add','empty'].includes(params.get('flow'))?[]:${JSON.stringify(items)};if(params.has('nanlite'))lines[0]={...lines[0],key:'nanlite-fixture',listingId:'34567890123456789012345678901234',slug:'nanlite-forza-300-light-kit',title:'Nanlite Forza 300 lighting kit',perDay:35,total:70};if(mode?.startsWith('repeat-'))lines[1]={...lines[0],key:'synthetic-camera-copy'};if(mode==='mixed')lines[1]={...lines[1],listingId:lines[0].listingId,start:'2030-11-10',end:'2030-11-11'};if(mode?.startsWith('marketing'))lines[0]={...lines[0],marketingOnly:true};if(params.has('minimum'))lines[0]={...lines[0],minimumRentalDays:2};window.__cartLines=lines;window.__cartAdds=window.__cartAdds||[];let listeners=new Set();const notify=()=>{window.__cartLines=lines;listeners.forEach(fn=>fn())};window.__setDurationScope=scope=>{window.__durationScope=scope;lines=[...lines];notify()};export function useCart(){React.useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>lines,()=>lines);const subtotal=lines.reduce((sum,i)=>sum+i.total,0);const remove=key=>{lines=lines.filter(i=>i.key!==key);notify()};const duplicateItem=key=>{const i=lines.find(x=>x.key===key);if(i){lines=[...lines,{...i,key:i.key+'-copy'}];notify()}};const clear=()=>{lines=[];notify()};const updateDates=(key,start,end,total,pickupTime,returnTime)=>{lines=lines.map(i=>{if(i.key!==key)return i;const days=Math.round((Date.parse(end+'T00:00:00Z')-Date.parse(start+'T00:00:00Z'))/86400000)+1;return{...i,key:i.listingId+'|'+start+'|'+days,start,end,days,total,perDay:total/days,pickupTime,returnTime}});notify()};const addAsync=async item=>{window.__cartAdds.push(item);lines=[...lines,{...item,key:item.listingId+'|'+item.start+'|'+item.days}];notify();return true};return{items:lines,subtotal,eligibleSubtotal:subtotal,checkoutScope:window.__durationScope===undefined?(params.has('scope-loading')?null:'guest'):window.__durationScope,membership:null,setMembership(){},promo:null,addAsync,remove,removeAsync:async key=>remove(key),duplicateItem,duplicateItemAsync:async key=>duplicateItem(key),clear,clearAsync:async()=>clear(),updateDates,updateDatesAsync:async(...args)=>{if(window.__delayDateSave){await new Promise(resolve=>window.__releaseDateSave=resolve);window.__canCommitDateSave=args[7]?.isCurrent?.()??true;if(!window.__canCommitDateSave)return;}updateDates(...args)}}}`,
  "@/components/booking/Calendar": `export function Calendar(){return <div data-testid="fixture-booking-calendar"/>}`,
  "./useCalendarStock": `export function useCalendarStock(){return{ready:true,error:false,unavailable:new Set(),partial:new Set(),retry:async()=>{},refreshRequired:false}}`,
  "@/lib/stockDisplayState": `export function stockDisplayState(result){if(!result)return'checking';if(result.stockStatus==='refresh_required'||result.ok==null)return'unknown';if(result.ok)return'available';return result.available===0?'unavailable':'kit-limit'}`,
  "@/lib/demandTracking": `export async function recordUnavailableDemand(track,item,qty){window.__demandSignals=window.__demandSignals||[];window.__demandSignals.push({item,qty})}`,
  "@/lib/dates": `export function isCalendarDate(value){return /^\\d{4}-\\d{2}-\\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value+'T00:00:00Z'))};export function dayMs(value){return Date.parse(value+'T00:00:00.000Z')};export function rentalDayMs(value){return Date.parse(value.slice(0,10)+'T00:00:00.000Z')};export function addDaysIso(start,count){const date=new Date(Date.parse(start+'T00:00:00Z')+count*86400000);return date.toISOString().slice(0,10)}`,
  "../../../shared/rentalDuration": `export function rentalPricingDays(start,end){return Math.max(1,Math.round((end-start)/86400000)+1)}export const isRentalDayCount=days=>Number.isSafeInteger(days)&&days>0`,
  "@/components/cart/CheckoutCode": `export function CheckoutCode(){return null}`,
  "@/components/cart/CancellationProtection": `export function CancellationProtection(){return null}`,
  "@/components/account/AccountProvider": `export function useAccount(){return{token:null,me:null,loading:false}}`,
  "@/components/account/useFreshVerification": `export function useFreshVerification(){return false}`,
  "@/components/checkout/NextAvailableRentalOptions": `export function NextAvailableRentalOptions(){return null}`,
  "@/lib/checkoutDraft": `export function browserCheckoutStorage(){return{getItem(){return null},setItem(){},removeItem(){}}};export function readCheckoutDraft(){return null};export function saveCheckoutDraft(){}`,
  "@/lib/legal": `export const AGREEMENTS=[];export function agreementsForSecurityPolicy(){return[]}`,
  "../../../shared/rentalAgreement": `export const DELIVERY_TERMS_VERSION='fixture';export const DELIVERY_ACCEPTANCE_TEXT='fixture'`,
  "../../../shared/rentalSecurity": `export const ASSESSMENT_SECURITY_POLICY_VERSION='assessment';export const SECURITY_POLICY_VERSION='setup-intent-v1';export const REFUNDABLE_DEPOSIT_POLICY_VERSION='deposit';export function hasCashDepositPolicy(){return false};export function isCardHoldSecurityPolicy(){return false};export function isSetupIntentSecurityPolicy(){return true};export function isImmediateClaimSecurityPolicy(){return true};export function savedCardChargeLimit(){return 50};export function setupIntentSecurityLimit(){return 50}`,
  "../../../shared/membershipSelection": `export function accountPricingContext(){return{}};export function shouldResetMembershipPreference(){return false};export function membershipOfferContext(){return'fixture'};export function membershipRecommendationPreview(){return[]}`,
  "@/lib/session": `export function getSessionId(){return'synthetic-session'};export function getCheckoutRecoverySessionId(){return'synthetic-checkout-session'}`,
  "next/link": `export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`,
  "next/navigation": `export function useRouter(){return{push(path){window.__route=path}}}`,
};

(async () => {
  const entry = `import React,{useState}from'react';import{createRoot}from'react-dom/client';import CartPage from './src/app/cart/page';import{BookingPanel}from'./src/components/booking/BookingPanel';function FixtureApp(){const[added,setAdded]=useState(false);const flow=new URLSearchParams(location.search).get('flow');if((flow==='marketing-add'||flow==='waitlist')&&!added)return <BookingPanel listing={{_id:'34567890123456789012345678901234',slug:'red-komodo-cinema-camera',title:'RED Komodo Cinema Camera',heroImage:'/fixtures/listings/sony-fx3.webp',pricing:{daily:100},depositAmount:0,minimumRentalDays:1,marketingOnly:flow==='marketing-add',bookable:flow!=='marketing-add'}} start="2030-11-06" end="2030-11-07" month={new Date('2030-11-01T00:00:00Z')} onPick={()=>{}} onEndChange={()=>{}} onMonthChange={()=>{}} unavailable={new Set()} onAdded={()=>setAdded(true)}/>;return <CartPage/>}createRoot(document.getElementById('root')).render(<FixtureApp/>);`;
  const plugin = { name: "cart-fixtures", setup(build) {
    build.onResolve({ filter: /^\.\/account\/AccountProvider$/ }, () => ({ path: "@/components/account/AccountProvider", namespace: "fixture" }));
    build.onResolve({ filter: /^@\/components\/SmartImage$/ }, () => ({ path: path.join(root, "src/components/SmartImage.tsx") }));
    build.onResolve({ filter: /^\.\/CartProvider$/ }, () => ({ path: "@/components/cart/CartProvider", namespace: "fixture" }));
    build.onResolve({ filter: /^convex\/react$/ }, () => ({ path: "convex-react", namespace: "fixture" }));
    build.onLoad({ filter: /^convex-react$/, namespace: "fixture" }, () => ({ loader: "js", contents: `export const useQuery=(ref,args)=>window.__query(ref,args);export const useQueries=requests=>Object.fromEntries(Object.entries(requests).map(([key,{query,args}])=>[key,window.__query(query,args)]));export const useAction=ref=>async args=>window.__action(ref)(args);export const useMutation=ref=>async args=>window.__action(ref)(args);export const useConvex=()=>({query:async(ref,args)=>window.__query(ref,args)});` }));
    build.onResolve({ filter: /^@cvx\/_generated\/api$/ }, () => ({ path: "generated-api", namespace: "fixture" }));
    build.onLoad({ filter: /^generated-api$/, namespace: "fixture" }, () => ({ loader: "js", contents: `export const api=new Proxy({}, {get:(_,namespace)=>new Proxy({}, {get:(_,name)=>String(namespace)+'.'+String(name)})});` }));
    for (const [specifier, contents] of Object.entries(modules)) {
      const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      build.onResolve({ filter: new RegExp("^" + escaped + "$") }, () => ({ path: specifier, namespace: "fixture" }));
      build.onLoad({ filter: new RegExp("^" + escaped + "$"), namespace: "fixture" }, () => ({ loader: "jsx", resolveDir: root, contents }));
    }
  } };
  const bundle = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, outdir: "/fixture", platform: "browser", format: "iife", jsx: "automatic", plugins: [plugin] });
  const js = bundle.outputFiles.find(file => file.path.endsWith(".js"));
  const cssModule = bundle.outputFiles.find(file => file.path.endsWith(".css"));
  const css = await require("postcss")([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const cameraPhoto = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640"><defs><linearGradient id="bg" y2="1"><stop stop-color="#41423f"/><stop offset=".62" stop-color="#252729"/><stop offset="1" stop-color="#17191a"/></linearGradient><radialGradient id="lamp"><stop stop-color="#e5b87f" stop-opacity=".8"/><stop offset="1" stop-color="#e5b87f" stop-opacity="0"/></radialGradient><linearGradient id="body" x2="0" y2="1"><stop stop-color="#35393b"/><stop offset=".45" stop-color="#1d2022"/><stop offset="1" stop-color="#0c0e10"/></linearGradient><linearGradient id="glass" x2="1" y2="1"><stop stop-color="#243239"/><stop offset=".42" stop-color="#14191d"/><stop offset=".72" stop-color="#627078"/><stop offset="1" stop-color="#151a1d"/></linearGradient></defs><rect width="960" height="640" fill="url(#bg)"/><circle cx="800" cy="120" r="170" fill="url(#lamp)"/><circle cx="105" cy="190" r="95" fill="#c89965" opacity=".09"/><path d="M0 480Q280 420 510 470T960 438V640H0Z" fill="#17191a"/><ellipse cx="490" cy="500" rx="320" ry="58" fill="#08090a" opacity=".82"/><rect x="250" y="244" width="465" height="236" rx="29" fill="#090b0d" opacity=".7"/><path d="M276 251Q276 218 315 218h114l33 36H312v220h-36z" fill="#272b2d" stroke="#515355" stroke-width="4"/><rect x="313" y="264" width="398" height="201" rx="20" fill="url(#body)" stroke="#55585a" stroke-width="5"/><path d="M347 264v-45q0-14 17-14h91q12 0 17 13l14 46" fill="#1d2022" stroke="#575a5b" stroke-width="5"/><rect x="493" y="229" width="110" height="30" rx="8" fill="#242729" stroke="#55585a" stroke-width="4"/><rect x="346" y="294" width="72" height="55" rx="8" fill="#141719" stroke="#67696a" stroke-width="4"/><rect x="357" y="303" width="48" height="34" rx="3" fill="#52636a"/><path d="M362 329l15-18 25 21" fill="none" stroke="#a6a89d" stroke-width="3" opacity=".6"/><rect x="606" y="290" width="71" height="17" rx="8" fill="#101214"/><circle cx="638" cy="328" r="6" fill="#b84531"/><circle cx="670" cy="329" r="6" fill="#c6a06f"/><circle cx="366" cy="378" r="10" fill="#121516" stroke="#85827a" stroke-width="3"/><circle cx="400" cy="379" r="7" fill="#121516" stroke="#777671" stroke-width="3"/><path d="M704 319h36q19 0 19 20v86q0 29-30 29h-25z" fill="#24282a" stroke="#5d5e5c" stroke-width="5"/><path d="M737 328h60q27 0 37 21l57 74q20 26 8 52l-14 29H741z" fill="#121517" stroke="#56585a" stroke-width="6"/><ellipse cx="864" cy="405" rx="54" ry="92" fill="#20282c" stroke="#b98d5d" stroke-width="8"/><ellipse cx="875" cy="405" rx="35" ry="72" fill="url(#glass)" stroke="#292d2f" stroke-width="8"/><ellipse cx="881" cy="405" rx="20" ry="52" fill="#1a272e" opacity=".85"/><path d="M858 350q28 11 34 48" fill="none" stroke="#c2d1cf" stroke-opacity=".5" stroke-width="7"/><path d="M284 451h402" stroke="#9b754f" stroke-opacity=".34" stroke-width="3"/><text x="346" y="447" fill="#b7b3a9" font-family="Arial,sans-serif" font-size="13" letter-spacing="4">CINEMA CAMERA</text><path d="M182 541h600" stroke="#d0aa7a" stroke-opacity=".12" stroke-width="2"/></svg>`)).webp({ quality: 88 }).toBuffer();
  const lensPhoto = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640"><defs><linearGradient id="bg" y2="1"><stop stop-color="#4a443c"/><stop offset=".65" stop-color="#282523"/><stop offset="1" stop-color="#181716"/></linearGradient><radialGradient id="light"><stop stop-color="#e1b77f" stop-opacity=".55"/><stop offset="1" stop-color="#e1b77f" stop-opacity="0"/></radialGradient><linearGradient id="barrel" x2="0" y2="1"><stop stop-color="#373532"/><stop offset=".2" stop-color="#121314"/><stop offset=".72" stop-color="#202223"/><stop offset="1" stop-color="#090a0b"/></linearGradient><linearGradient id="front" x2="1" y2="1"><stop stop-color="#263943"/><stop offset=".35" stop-color="#11191e"/><stop offset=".7" stop-color="#52636b"/><stop offset="1" stop-color="#101619"/></linearGradient></defs><rect width="960" height="640" fill="url(#bg)"/><circle cx="760" cy="165" r="225" fill="url(#light)"/><path d="M0 492Q260 430 520 478T960 450V640H0Z" fill="#171615"/><ellipse cx="484" cy="493" rx="345" ry="60" fill="#090909" opacity=".78"/><path d="M180 269h105q34 0 50 25l43-18h275q35 0 51 33l43 104q12 30-8 55l-25 31H242q-48 0-63-48l-26-119q-8-37 27-63z" fill="url(#barrel)" stroke="#5b564e" stroke-width="7"/><path d="M261 293l40 171m65-179l32 191m65-187l21 185m63-184l12 183m63-178l5 164" fill="none" stroke="#82725f" stroke-width="8" opacity=".8"/><path d="M324 290v177m149-182v183m133-179v177" stroke="#0a0c0e" stroke-width="15" opacity=".82"/><path d="M359 285v179m148-182v185m133-178v170" stroke="#c19a69" stroke-width="3" opacity=".6"/><path d="M236 302q-42 5-39 42l22 100q7 29 38 29h42l-37-172z" fill="#272b2d" stroke="#979083" stroke-width="5"/><ellipse cx="218" cy="395" rx="57" ry="94" fill="#121719" stroke="#a17c52" stroke-width="9"/><ellipse cx="204" cy="395" rx="36" ry="67" fill="url(#front)" stroke="#242a2c" stroke-width="8"/><ellipse cx="198" cy="395" rx="20" ry="48" fill="#14232a" opacity=".9"/><path d="M181 355q25 14 30 48" fill="none" stroke="#d3e0dc" stroke-width="7" stroke-opacity=".48"/><rect x="724" y="321" width="49" height="104" rx="10" fill="#151719" stroke="#6d655a" stroke-width="5"/><path d="M758 340h-35m35 17h-35m35 17h-35m35 17h-35m35 17h-35" stroke="#b69368" stroke-width="3" opacity=".72"/><text x="365" y="386" fill="#b8b2a8" font-family="Arial,sans-serif" font-size="15" letter-spacing="5" transform="rotate(-2 365 386)">G MASTER · 24–70</text><path d="M245 529h470" stroke="#d0aa7a" stroke-opacity=".13" stroke-width="2"/></svg>`)).webp({ quality: 88 }).toBuffer();
  const page = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>${css.css}${cssModule?.text ?? ""}html,body,#root{min-height:100%;margin:0;background:#090909;color:#f6f4f0;font-family:Arial,sans-serif}button{cursor:pointer}input,button{font:inherit}</style><div id="root"></div><script>window.__route='';window.__queries=[];window.__query=(ref,args)=>{window.__queries.push({ref,args});if(ref==='availability.forCartLines'){const available=!location.search.includes('flow=waitlist');return{lines:args.items.map(()=>({ok:available,available:available?1:0,demanded:1}))}};return ref==='availability.forCart'&&args!=='skip'?Object.fromEntries(args.items.map(i=>[i.listingId,{ok:true}])):undefined};window.__action=ref=>async args=>{if(ref==='checkout.priceQuote'){const priced=(args?.items??[]).map(i=>{const days=Math.round((i.end-i.start)/86400000)+1,dailyRate=i.listingId==='12345678901234567890123456789012'?100:35,total=days===3?dailyRate*days*.9:dailyRate*days;return{...i,dailyRate,total}});return{items:priced,subtotal:priced.reduce((sum,i)=>sum+i.total,0)}}return{items:(args?.items??[]).map(i=>({...i,total:i.total})),subtotal:270}};</script><script src="/bundle.js"></script>`;
  const fixturePage = page.replace('<script src="/bundle.js"></script>', `<script>const previousAction=window.__action;window.__action=ref=>ref==='sync.refreshCartDurationStock'?async args=>{const availability=await window.__query('availability.forCart',args);const available=availability?.[args.items[args.lineIndex].listingId]?.ok;return typeof available==='boolean'?{checkedAt:Date.now(),available,otherUnconfirmedIndices:args.items.flatMap((item,index)=>index!==args.lineIndex&&availability[item.listingId]?.ok!==true?[index]:[])}:null}:previousAction(ref);</script><script src="/bundle.js"></script>`);
  const imageRequests = [];
  const server = http.createServer((req, res) => { if (req.url === "/images/membership-cinema-iris.webp") { res.setHeader("content-type", "image/webp"); return res.end(fs.readFileSync(path.join(root, "public/images/membership-cinema-iris.webp"))); } if (req.url === "/bundle.js") { res.setHeader("content-type", "text/javascript"); res.end(js.text); return; } if (req.url?.startsWith("/fixtures/listings/")) imageRequests.push(req.url); if (req.url === "/fixtures/listings/missing-camera.webp") { res.statusCode = 404; res.end("missing synthetic primary image"); return; } if (req.url === "/fixtures/listings/sony-fx3.webp") { res.setHeader("content-type", "image/webp"); res.setHeader("cache-control", "public, max-age=3600"); res.end(cameraPhoto); return; } if (req.url === "/fixtures/listings/sony-24-70.webp") { res.setHeader("content-type", "image/webp"); res.setHeader("cache-control", "public, max-age=3600"); res.end(lensPhoto); return; } res.setHeader("content-type", "text/html"); res.end(fixturePage); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-cart-mobile-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.DBC_CHROME_PATH || process.env.CHROME_BIN || "/usr/bin/google-chrome" })).chrome;
  let browserLaunchError;
  chrome.on("error", error => { browserLaunchError = error; });
  const browserClosed = new Promise(resolve => chrome.once("close", resolve));
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { if (browserLaunchError || chrome.exitCode !== null || chrome.signalCode !== null) break; try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    if (browserLaunchError) throw browserLaunchError;
    assert(port, "Synthetic browser starts");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect();
    await browser.cmd("Page.enable"); await browser.cmd("Runtime.enable");
    for (const width of [320, 390, 768, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
      await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?flow=empty&width=${width}` });
      for (let attempt=0;attempt<100&&!await browser.evaluate(`location.search.includes('width=${width}')&&!!document.querySelector('main a[href="/gear"]')`);attempt++) await wait(50);
      const empty = await browser.evaluate(`(()=>{const main=document.querySelector('main'),link=main.querySelector('a[href="/gear"]'),r=link.getBoundingClientRect(),m=main.getBoundingClientRect();return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,linkTop:r.top,mainHeight:m.height,linkHeight:r.height}})()`);
      assert(empty.scrollWidth<=width+1&&empty.linkTop<430&&empty.mainHeight<250&&empty.linkHeight>=44, `Empty basket keeps the browse action close to the banner at ${width}px: ${JSON.stringify(empty)}`);
    }
    const browserErrors=[];browser.on(event=>{if(event.method==='Runtime.exceptionThrown')browserErrors.push(JSON.stringify(event.params.exceptionDetails));if(event.method==='Runtime.consoleAPICalled'&&event.params.type==='error')browserErrors.push(event.params.args?.map(arg=>arg.value??arg.description).join(' '))});
    if (process.env.DBC_AVAILABILITY_ALERT_RECEIPT_ONLY === "1") {
      const selector=`input[aria-label="Availability alert email"]`;
      for (const width of [320,1440]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?flow=waitlist`});
        for(let i=0;i<80&&!await browser.evaluate(`!!document.querySelector('${selector}')`);i++)await wait(30);
        assert(await browser.evaluate(`!!document.querySelector('${selector}')`));
        await browser.evaluate(`(() => {
          window.__alertRequests=[];
          const actual=window.__action;
          window.__action=ref=>ref==='waitlist.add'?args=>new Promise(resolve=>window.__alertRequests.push({args,resolve})):actual(ref);
          const timer=window.setTimeout;
          window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?180:ms,...args);
          window.__alertInput=address=>{const input=document.querySelector('${selector}');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,address);input.dispatchEvent(new Event('input',{bubbles:true}))};
          window.__alertSubmit=()=>document.querySelector('${selector}').form.querySelector('button').click();
          window.__alertInput('first@example.invalid');
        })()`);
        await browser.evaluate('window.__alertSubmit()');
        for(let i=0;i<80&&!await browser.evaluate(`document.body.innerText.includes('Couldn’t confirm the alert')`);i++)await wait(30);
        assert.equal(await browser.evaluate('window.__alertRequests.length'),1);
        if(width===1440){
          await browser.evaluate(`window.__alertInput('second@example.invalid');window.__alertRequests[0].resolve({ok:true})`);
          await wait(50);
          assert(await browser.evaluate(`!!document.querySelector('${selector}')`),'Old email receipt cannot replace an edited form');
          await browser.evaluate('window.__alertSubmit();window.__alertRequests[1].resolve({ok:true})');
          assert.equal(await browser.evaluate('window.__alertRequests[1].args.email'),'second@example.invalid');
        }else await browser.evaluate('window.__alertRequests[0].resolve({ok:true})');
        for(let i=0;i<80&&!await browser.evaluate(`document.body.innerText.includes('We’ll email you if it frees up')`);i++)await wait(30);
        assert(await browser.evaluate(`document.body.innerText.includes('We’ll email you if it frees up')`));
        assert.equal(await browser.evaluate(`document.body.innerText.includes('Couldn’t confirm the alert')`),false);
      }
      console.log('PASS availability alert late receipts and recipient changes at 320 and 1440 px.');
      return;
    }
    if (process.env.DBC_SUBSCRIBE_VISUAL_ONLY === "1") {
      const output = process.env.DBC_CHECKOUT_VISUAL_OUTPUT || "/tmp/dbc-checkout-visual";
      fs.mkdirSync(output, {recursive:true});
      for (const width of [320, 390, 768, 1440]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride", {width, height:980, deviceScaleFactor:1, mobile:width<600});
        await browser.cmd("Page.navigate", {url:`http://127.0.0.1:${server.address().port}/?stock=available&membership-visual`});
        for (let attempt=0; attempt<100 && !await browser.evaluate(`!!document.querySelector('[data-testid="membership-upsell"]')`); attempt++) await wait(50);
        const valid = await browser.evaluate(`(() => {
          const card = document.querySelector('[data-testid="membership-upsell"]');
          if (!card) return false;
          card.scrollIntoView({block:'center'});
          const bounds = card.getBoundingClientRect();
          return bounds.left >= 0 && bounds.right <= innerWidth && card.scrollWidth <= card.clientWidth + 1
            && card.querySelectorAll('.membership-offer-benefits li').length === (card.dataset.membershipDesign === 'gold' ? 4 : 2)
            && [...card.querySelectorAll('.membership-offer-title, .membership-offer-benefits li, .membership-offer-join')]
              .every(el => el.scrollWidth <= el.clientWidth + 1)
            && card.querySelector('a[href="/legal/membership"]') !== null
            && document.documentElement.scrollWidth <= innerWidth;
        })()`);
        assert.equal(valid, true, `Subscription card fits basket at ${width}px`);
        await wait(240);
        const screenshot = await browser.cmd('Page.captureScreenshot', {format:'png'});
        fs.writeFileSync(path.join(output, `subscribe-basket-${width}.png`), Buffer.from(screenshot.data,'base64'));
      }
      return;
    }
    for (const [mode, unavailable] of [['unknown',false],['unavailable',true],['available',false]]) {
      await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?stock=${mode}` });
      for (let attempt=0; attempt<100 && !await browser.evaluate(`!!document.querySelector('[data-testid="basket-summary"]')`); attempt++) await wait(50);
      assert.equal(await browser.evaluate(`document.body.textContent.includes('Unavailable for these dates')`), unavailable, `${mode} stock is not confused with a confirmed shortage`);
      if (mode === 'unavailable') {
        const notice = await browser.evaluate(`document.querySelector('[data-testid="cart-stock-check"]')?.innerText`);
        assert.match(notice, /Some gear is unavailable for these dates/, 'A confirmed shortage has a clear stock summary');
        assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="cart-stock-check"] a[href^="#basket-alternatives-"]')`), true, 'The summary links to actual alternatives');
      }
      if (mode === 'unknown') assert.equal(await browser.evaluate(`(()=>[...document.querySelectorAll('button')].some(button=>button.disabled&&button.textContent.includes('Check availability')))()`),true,'unknown shared stock remains blocked at checkout');
    }
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?stock=checkout-race` });
    for (let attempt=0; attempt<100 && !await browser.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Secure checkout'))`); attempt++) await wait(50);
    await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Secure checkout')).click()`);
    for (let attempt=0; attempt<100 && !await browser.evaluate(`!!window.__releaseCheckoutStock`); attempt++) await wait(50);
    await browser.evaluate(`window.dispatchEvent(new Event('fixture:pause'))`);
    for (let attempt=0; attempt<100 && !await browser.evaluate(`!!document.querySelector('[data-testid="checkout-paused-button"]')`); attempt++) await wait(50);
    await browser.evaluate(`window.__releaseCheckoutStock()`);
    await wait(100);
    assert.notEqual(await browser.evaluate(`window.__route`), '/checkout', 'A stock check that started before checkout paused cannot navigate into checkout');
    await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?stock=checkout-race` });
    for (let attempt=0; attempt<100 && !await browser.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Secure checkout'))`); attempt++) await wait(50);
    await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Secure checkout')).click()`);
    for (let attempt=0; attempt<100 && !await browser.evaluate(`!!window.__releaseCheckoutStock`); attempt++) await wait(50);
    await browser.evaluate(`window.__setFixtureShortage(true)`);
    for (let attempt=0; attempt<100 && !await browser.evaluate(`document.body.innerText.includes('Some gear is unavailable for these dates.')`); attempt++) await wait(50);
    await browser.evaluate(`window.__releaseCheckoutStock()`);
    await wait(100);
    assert.notEqual(await browser.evaluate(`window.__route`), '/checkout', 'An earlier positive stock response cannot override a newer shortage');
    await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?stock=quote-paused` });
    for (let attempt=0; attempt<100 && !await browser.evaluate(`!!document.querySelector('[data-testid="checkout-paused-button"]')`); attempt++) await wait(50);
    const pausedRetry = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry checkout status')`;
    assert(await browser.evaluate(`!!(${pausedRetry})`), 'An authoritative quote pause offers a fresh status check while client settings still say open');
    assert(await browser.evaluate(`document.querySelector('[data-testid="checkout-paused-button"]').disabled`), 'The paused booking action cannot bypass the retry');
    await browser.evaluate(`(${pausedRetry}).click()`);
    for (let attempt=0; attempt<100 && !await browser.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent.includes('Secure checkout'))`); attempt++) await wait(50);
    assert(await browser.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent.includes('Secure checkout'))`), 'Successful recheck restores booking for the existing basket');
    for (const mode of ['repeat-shortage','repeat-blocked','mixed']) {
      await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?stock=${mode}` });
      for (let attempt=0; attempt<100 && !await browser.evaluate(`!!document.querySelector('[data-testid="basket-summary"]')`); attempt++) await wait(50);
      assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('[data-fixture-replacement-key]')].map(element=>element.dataset.fixtureReplacementKey)`), ['synthetic-camera'], `One replacement panel is mounted on the affected rental group leader (${mode})`);
      assert(await browser.evaluate(`[...document.querySelectorAll('a[href^="#basket-alternatives-"]')].some(link=>document.getElementById(link.hash.slice(1))?.querySelector('[data-fixture-replacement-key]'))`), "Unavailable rows link to their group's panel");
    }
    for (const mode of ['marketing','marketing-unavailable','marketing-stale','quote-retired']) {
      await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?stock=${mode}` });
      for (let attempt=0; attempt<100 && !await browser.evaluate(`!!document.querySelector('[data-testid="basket-summary"]')`); attempt++) await wait(50);
      for (let attempt = 0; attempt < 100 && await browser.evaluate(`document.body.textContent.split('Can’t be included in this booking').length-1`) !== 1; attempt++) await wait(40);
      const unavailableNoticeCount = await browser.evaluate(`document.body.textContent.split('Can’t be included in this booking').length-1`);
      assert.equal(unavailableNoticeCount, 1, `Only the unavailable listing is identified (${mode})`);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="cart-stock-check"]')?.textContent.includes('Availability checked.')`),false,'The stock banner never implies the mixed basket is available');
      assert.match(await browser.evaluate(`document.querySelector('[data-testid="cart-stock-check"]').textContent`),/Replace or remove it to continue/);
      assert.equal(await browser.evaluate(`[...document.querySelectorAll('button')].some(button=>button.disabled&&button.textContent.includes('Resolve unavailable gear'))`),true,`${mode} requires resolving marketing-only stock before checkout`);
      if (mode === 'quote-retired') {
        const before = await browser.evaluate('window.__cartLines');
        await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Restore original stock').click()`);
        for (let attempt=0; attempt<100 && !await browser.evaluate(`document.querySelector('[data-testid="basket-due"]')?.textContent==='£270.00'`); attempt++) await wait(50);
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="basket-due"]').textContent`), '£270.00', 'Recovered original stock refreshes the parent basket price');
        assert.deepEqual(await browser.evaluate('window.__cartLines'), before, 'The same items, dates and quantities remain in the basket');
      }
      if (mode === 'marketing') {
        assert.equal(await browser.evaluate(`location.pathname==='/'&&document.querySelector('header')?.textContent.includes('DB CINEMA')&&!!document.querySelector('[data-testid="basket-summary"]')`),true,'The explicit local fixture is the DB Cinema basket route');
        assert.equal(await browser.evaluate(`window.__cartLines.length===2&&window.__cartLines[0].marketingOnly===true&&window.__cartLines[1].marketingOnly!==true`),true,'The screenshot contains a mixed marketing and owned basket');
        await wait(900);
        fs.writeFileSync('/tmp/dbc-marketing-mixed-basket-390.png',Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
      }
    }
    for (const [width,height] of [[320,844],[390,844],[768,900],[1280,900],[1440,1000]]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?flow=marketing-add`});
      for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="booking-add-to-kit"]')`);attempt++)await wait(50);
      const marketingEntry=await browser.evaluate(`(()=>({cart:window.__cartLines,button:document.querySelector('[data-testid="booking-add-to-kit"]')?.outerHTML,body:document.body.innerText.slice(0,500)}))()`);
      assert.equal(marketingEntry.cart?.length===0&&marketingEntry.button?.includes('Add to kit')&& !marketingEntry.button?.includes('disabled'),true,`Marketing listing keeps its normal add-to-kit action at ${width}px: ${JSON.stringify(marketingEntry)} errors=${JSON.stringify(browserErrors)}`);
      assert.equal(await browser.evaluate(`!/marketing\\s+only/i.test(document.body.textContent)&&!/not available to rent/i.test(document.body.textContent)`),true,`The product detail is presented normally before the item reaches the basket at ${width}px`);
      await browser.evaluate(`document.querySelector('[data-testid="booking-add-to-kit"]').click()`);
      for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="basket-summary"]')`);attempt++)await wait(50);
      assert.equal(await browser.evaluate(`window.__cartAdds.length===1&&window.__cartAdds[0].marketingOnly===true&&window.__cartLines.length===1&&window.__cartLines[0].marketingOnly===true`),true,`The normal add action retains the unavailable-item flag in the basket at ${width}px`);
      assert.equal(await browser.evaluate(`document.body.textContent.includes('RED Komodo Cinema Camera')&&document.body.textContent.includes('Can’t be included in this booking · See alternatives')`),true,`The basket marks the added RED listing unavailable at ${width}px`);
      assert.equal(await browser.evaluate(`!/marketing\\s+only/i.test(document.body.textContent)`),true,`The basket explains availability without exposing internal terminology at ${width}px`);
      const blockedSummary=await browser.evaluate(`(()=>{const summary=document.querySelector('[data-testid="basket-summary"]');return{ text:summary?.innerText??'',due:summary?.querySelector('[data-testid="basket-due"]')?.innerText,subtotal:summary?.innerText.includes('Rental subtotal\\nUnavailable'),promo:!!summary?.querySelector('[aria-label="Promo or referral code"]'),membership:summary?.innerText.includes('Membership pricing is checked at checkout')}})()`);
      assert.equal(blockedSummary.due,'Unavailable',`The unavailable item cannot display a stale payable total at ${width}px: ${JSON.stringify(blockedSummary)}`);
      assert.equal(blockedSummary.subtotal,true,`The subtotal is withheld while unavailable gear remains at ${width}px`);
      assert.equal(/£\\s?\\d/.test(blockedSummary.text),false,`No stale quote or credit value is shown as payable while unavailable gear remains at ${width}px`);
      assert.equal(blockedSummary.promo||blockedSummary.membership,false,`Price adjustments are hidden until the unavailable item is resolved at ${width}px`);
      assert.equal(blockedSummary.text.includes('Choose a replacement or remove unavailable gear to continue.'),true,`The summary explains the next step in plain language at ${width}px`);
      const checkoutControls=await browser.evaluate(`([...document.querySelectorAll('button')]).map(button=>({text:button.textContent.trim(),disabled:button.disabled,testId:button.getAttribute('data-testid')}))`);
      assert.equal(checkoutControls.some(button=>button.disabled&&/Resolve unavailable gear|Replace or remove unavailable gear to continue/.test(button.text)),true,`The basket disables checkout while the unavailable listing remains at ${width}px: ${JSON.stringify(checkoutControls)}`);
      assert.equal(await browser.evaluate(`window.__route!=='/checkout'&&window.__demandSignals?.length===1`),true,`Demand is recorded without reaching checkout or payment at ${width}px`);
      if(width===390) await wait(900);
      fs.writeFileSync(`/tmp/dbc-marketing-basket-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
    }
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?stock=mixed`});
    for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="basket-summary"]')`);attempt++)await wait(50);
    assert.equal(await browser.evaluate(`window.__cartLines[0].listingId===window.__cartLines[1].listingId`),true,'Fixture repeats one listing on separate dates');
    assert.equal(await browser.evaluate(`document.body.textContent.split('Unavailable for these dates').length-1`),1,'Only the unavailable period displays a shortage');
    assert.equal(await browser.evaluate(`(()=>[...document.querySelectorAll('button')].some(button=>button.disabled&&button.textContent.includes('Resolve availability')))()`),true,'A single unavailable period still blocks checkout');
    const mixedShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync('/tmp/dbc-cart-per-line-390.png',Buffer.from(mixedShot.data,'base64'));
    const until = async (expression, label) => { for (let i = 0; i < 300; i++) { if (await browser.evaluate(expression)) return; await wait(50); } throw new Error(`Timed out: ${label}; state=${JSON.stringify(await browser.evaluate("({cart:window.__cartLines?.length, release:!!window.__releaseAvailability, queries:window.__queries?.map(query=>query.ref), action:!!window.__action, offer:!!document.querySelector('[data-testid=cart-duration-preview]')})"))}; page=${await browser.evaluate("document.documentElement.outerHTML.slice(-500)")}`); };
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?scope-loading=1` });
    await until(`location.search.includes('scope-loading')&&!!document.querySelector('[data-testid="cart-duration-control"]')`, "duration controls render before basket account resolution");
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Add one rental day"]').disabled`),true);
    await browser.evaluate(`window.__setDurationScope('guest')`);
    await until(`document.querySelector('[data-testid="cart-duration-preview"]')?.innerText.includes('£270.00')`, "the automatic third-day quote recovers when the basket scope becomes ready");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}` });
    await until(`!!document.querySelector('[data-testid="basket-summary"]')`, "synthetic cart renders");
    assert.equal(await browser.evaluate(`(()=>{const protection=document.querySelector('[data-testid="basket-free-cancellation"]');return protection?.nextElementSibling?.textContent.includes('Estimated basket total')&&protection.querySelector('a')?.getAttribute('href')==='/legal/cancellation?version=fixture-v1'})()`),true,'Cart places the free cancellation terms immediately before the estimated basket total');
    await until(`(()=>{const images=[...document.querySelectorAll('img[alt="Sony FX3 cinema camera"],img[alt="Sony 24–70mm f/2.8 G Master lens"]')];return images.length===2&&images.every(image=>image.complete&&image.naturalWidth>0&&image.classList.contains('loaded'))})()`, "both synthetic catalog photos load through SmartImage");
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="cart-item-date-range"]')?.textContent.trim()`), "6 Nov – 7 Nov 2030 · 2d", "Basket dates use a compact, unambiguous London display");
    const imageProof = await browser.evaluate(`(()=>[...document.querySelectorAll('img[alt="Sony FX3 cinema camera"],img[alt="Sony 24–70mm f/2.8 G Master lens"]')].map(image=>({alt:image.alt,src:new URL(image.src).pathname,width:image.naturalWidth,height:image.naturalHeight,loaded:image.classList.contains('loaded')})))()`);
    assert.deepEqual(imageProof.map(item=>item.src), ["/fixtures/listings/sony-fx3.webp", "/fixtures/listings/sony-24-70.webp"], `Cart renders the resolved primary/fallback catalog image URLs: ${JSON.stringify(imageProof)}`);
    assert(imageProof.every(item=>item.width>=640&&item.height>=400&&item.loaded), `Cart thumbnails are real raster listing photos, not glyphs: ${JSON.stringify(imageProof)}`);
    assert(imageRequests.includes("/fixtures/listings/missing-camera.webp"), "SmartImage tries the listing primary image before switching to its available fallback source");
    const out = "/tmp/dbc-cart-mobile-audit"; fs.mkdirSync(out, { recursive: true });
    for (const [width,height] of [[320,640],[390,844],[430,932],[768,900],[1280,900]]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
      await wait(80);
      const geometry = await browser.evaluate(`(()=>{const nodes=[...document.querySelectorAll('main, [data-testid="basket-summary"], input, button, [data-cart-dates],img[alt="Sony FX3 cinema camera"],img[alt="Sony 24–70mm f/2.8 G Master lens"]')].filter(e=>e.getBoundingClientRect().width>0);return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,docHeight:document.documentElement.scrollHeight,outside:nodes.filter(e=>{const r=e.getBoundingClientRect();return r.left < -1 || r.right > innerWidth+1}).map(e=>({tag:e.tagName,text:e.innerText?.slice(0,32),left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right})).slice(0,5),images:[...document.querySelectorAll('img[alt="Sony FX3 cinema camera"],img[alt="Sony 24–70mm f/2.8 G Master lens"]')].map(i=>({alt:i.alt,loaded:i.complete&&i.naturalWidth>0,src:new URL(i.src).pathname}))}})()`);
      assert.equal(geometry.scrollWidth <= width, true, `Cart has no horizontal overflow at ${width}px: ${JSON.stringify(geometry)}`);
      assert.deepEqual(geometry.outside, [], `Cart controls fit at ${width}px: ${JSON.stringify(geometry)}`);
      assert(geometry.images.length===2&&geometry.images.every(image=>image.loaded), `Both actual product thumbnails remain loaded at ${width}px: ${JSON.stringify(geometry.images)}`);
      if(width>=768){const offer=await browser.evaluate(`(()=>{const preview=document.querySelector('[data-testid="cart-duration-preview"]'),card=preview?.closest('.spot');return{preview:preview?.getBoundingClientRect().width??0,card:card?.getBoundingClientRect().width??0}})()`);assert(offer.preview>=offer.card*.7,`The duration offer uses the card width at ${width}px: ${JSON.stringify(offer)}`);}
      if(width<768){const remove=await browser.evaluate(`(()=>{const r=document.querySelector('button[aria-label="Remove Sony FX3 cinema camera"]')?.getBoundingClientRect();return{width:r?.width??0,height:r?.height??0,left:r?.left??0,right:r?.right??0}})()`);assert(remove.width>=44&&remove.height>=44&&remove.left>=0&&remove.right<=width,`Phone remove control has a 44×44px hit area without escaping the viewport at ${width}px: ${JSON.stringify(remove)}`);}
      assert.equal(await browser.evaluate(`document.querySelectorAll('[data-checkout-item-times]').length`), 0, "Cart does not ask for exact pickup/return times");
      if (width < 768) assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="mobile-checkout-dock"]')`), true, "Phone cart keeps a checkout action visible");
      const shot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(path.join(out, `cart-${width}x${height}-top.png`), Buffer.from(shot.data, "base64"));
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
    await until(`document.querySelector('[data-testid="cart-duration-preview"]')?.innerText.includes('Add one more day for £70.00 more')`, "two-day basket automatically shows the exact server-quoted third-day offer");
    const thirdDayPreview = await browser.evaluate(`document.querySelector('[data-testid="cart-duration-preview"]').innerText`);
    assert.match(thirdDayPreview, /Add one more day for £70\.00 more[\s\S]*£270\.00[\s\S]*\+£70\.00[\s\S]*Save £30\.00 compared with three daily rates/i, `Two-day camera offer automatically previews the exact server-quoted third-day amount, incremental charge and daily-rate saving: ${thirdDayPreview}`);
    const offerActions = await browser.evaluate(`(()=>{const preview=document.querySelector('[data-testid="cart-duration-preview"]'),box=preview.getBoundingClientRect();return [...preview.querySelectorAll('button')].map(button=>{const r=button.getBoundingClientRect();return{text:button.innerText.trim(),left:r.left,right:r.right,width:r.width,height:r.height,scrollWidth:button.scrollWidth,clientWidth:button.clientWidth,whiteSpace:getComputedStyle(button).whiteSpace,inside:r.left>=box.left-1&&r.right<=box.right+1}})})()`);
    assert.equal(offerActions.length, 2, `The duration offer shows a clear keep-or-apply choice at 320px: ${JSON.stringify(offerActions)}`);
    assert(offerActions.every(action=>action.height>=44&&action.width>0&&action.inside&&action.whiteSpace==='nowrap'&&action.scrollWidth<=action.clientWidth), `Both duration actions stay touch-sized, inside the card and on one line at 320px: ${JSON.stringify(offerActions)}`);
    await browser.evaluate(`document.querySelector('[data-testid="cart-duration-preview"]').scrollIntoView({block:'center'})`);
    await wait(100);
    const offerActionsShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(out, "cart-320-duration-offer-actions.png"), Buffer.from(offerActionsShot.data, "base64"));
    await browser.evaluate(`window.__previousQuery=window.__query;window.__query=(ref,args)=>ref==='availability.forCart'?new Promise(resolve=>{window.__releaseAvailability=()=>resolve(window.__previousQuery(ref,args))}):window.__previousQuery(ref,args);document.querySelector('button[aria-label="Remove Sony 24–70mm f/2.8 G Master lens"]').click()`);
    await until(`window.__cartLines.length===1&&!!window.__releaseAvailability`,'A changed basket starts a new stock check');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="cart-duration-preview"]')`),false,'The old offer disappears while the changed basket is rechecked');
    await browser.evaluate(`window.__releaseAvailability()`);
    await browser.evaluate(`window.__previousBasketDocument=true`);
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    await until(`window.__previousBasketDocument!==true&&window.__cartLines?.length===2&&document.querySelector('[data-testid="cart-duration-preview"]')?.innerText.includes('Add one more day for £70.00 more')`,'A fresh two-item basket restores its offer');
    const extensionCheck = await browser.evaluate(`window.__queries.filter(query=>query.ref==='availability.forCart').map(query=>query.args.items).find(lines=>lines?.length===2&&lines.some(line=>line.end===Date.parse('2030-11-08T00:00:00Z'))&&lines.some(line=>line.end===Date.parse('2030-11-07T00:00:00Z')))`);
    assert.equal(extensionCheck?.length, 2, "Adding a day checks availability for every item in the basket");
    assert.deepEqual(extensionCheck.map(line=>line.end).sort(), [Date.parse('2030-11-07T00:00:00Z'), Date.parse('2030-11-08T00:00:00Z')], "The availability check extends only the selected listing and preserves the other line");
    assert.match(thirdDayPreview,/Item rental total\s*£270\.00/i,'The duration quote labels £270.00 as the individual item’s rental total');
    assert.doesNotMatch(thirdDayPreview,/\b(?:basket total|order total|total due|final total)\b/i,'The duration quote does not label the item price as the checkout total');
    await browser.evaluate(`window.__savedQuery=window.__query;window.__query=(ref,args)=>ref==='availability.forCart'?Object.fromEntries(args.items.map(item=>[item.listingId,{ok:false}])):window.__savedQuery(ref,args)`);
    await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="cart-duration-preview"] button')).find(button=>button.innerText.includes('Apply 3 days'))?.click()`);
    await until(`document.querySelector('[data-testid="cart-duration-unavailable"]')?.textContent.includes('Unavailable for these dates')`,'Confirmation rechecks availability and reports a late stock change');
    assert.equal(await browser.evaluate(`window.__cartLines[0].days`),2,'A stale offer cannot update the basket after stock changes');
    await browser.evaluate(`window.__query=window.__savedQuery;document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Add one rental day"]')?.click()`);
    await until(`document.querySelector('[data-testid="cart-duration-preview"]')?.innerText.includes('£270.00')`,'The renter can refresh the offer once stock is available');
    await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="cart-duration-preview"] button')).find(button=>button.innerText.includes('Apply 3 days'))?.click()`);
    await until(`document.querySelector('[data-testid="cart-item-date-range"]')?.textContent.includes('8 Nov 2030 · 3d')`, "confirmed third day updates the basket and duration");
    assert.equal(await browser.evaluate(`window.__cartLines[0].total`), 270, "Applying the offer uses the exact price quote rather than a client-side discount calculation");
    const appliedOffer = await browser.evaluate(`document.querySelector('[data-testid="cart-third-day-applied"]')?.innerText`);
    assert.match(appliedOffer, /3-day price applied[\s\S]*save £30\.00 total vs daily rates/i, `Applied tier saving remains visible on the basket line: ${appliedOffer}`);
    let thirdDayShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(out, "cart-320-third-day-rate.png"), Buffer.from(thirdDayShot.data, "base64"));
    await browser.evaluate(`document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Remove one rental day"]')?.click()`);
    await until(`document.querySelector('[data-testid="cart-duration-preview"]')?.innerText.includes('£200.00')`, "removing one day shows the freshly quoted lower duration");
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="cart-duration-preview"]').innerText`), /2-day rental quote[\s\S]*£200\.00[\s\S]*−£70\.00/i, "The decrement preview shows the exact new total and amount removed");
    await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="cart-duration-preview"] button')).find(button=>button.innerText.includes('Apply 2 days'))?.click()`);
    await until(`document.querySelector('[data-testid="cart-item-date-range"]')?.textContent.includes('7 Nov 2030 · 2d')`, "confirmed decrement updates the end date and billed duration");
    assert.equal(await browser.evaluate(`window.__cartLines[0].total`), 200, "Decrement uses the quote returned by the server");
    await browser.evaluate(`document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Remove one rental day"]')?.click()`);
    await until(`document.querySelector('[data-testid="cart-duration-offer-title"]')?.textContent==='1-day rental quote'&&document.querySelector('[data-testid="cart-duration-preview"]')?.innerText.includes('£100.00')`, "one-day minimum can be previewed");
    await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="cart-duration-preview"] button')).find(button=>button.innerText.includes('Apply 1 day'))?.click()`);
    await until(`document.querySelector('[data-testid="cart-item-date-range"]')?.textContent.includes('6 Nov 2030 · 1d')`, "one-day minimum applies cleanly");
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Remove one rental day"]')?.disabled`), true, "A one-day rental cannot be shortened below its minimum");
    await browser.evaluate(`document.querySelector('[data-testid="mobile-checkout-dock"] button').click()`);
    await until(`window.__route==='/checkout'`, "checkout action continues to checkout without asking for times in the cart");
    await browser.evaluate(`document.querySelector('[data-cart-dates] button').click()`);
    await until(`!!document.querySelector('[data-cart-dates] input[type=date]')`, "cart date editor opens");
    assert.equal(await browser.evaluate(`document.querySelectorAll('[data-cart-dates] input[type="time"]').length`), 0, "Date editor leaves exact times for checkout");
    const dateLayout = await browser.evaluate(`(()=>{const es=[...document.querySelectorAll('[data-cart-dates] input')],rs=es.map(e=>e.getBoundingClientRect());return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,boxes:rs.map(r=>({left:r.left,right:r.right,width:r.width}))}})()`);
    assert.equal(dateLayout.scrollWidth <= 320, true, `Date editor stays within 320px: ${JSON.stringify(dateLayout)}`);
    assert(dateLayout.boxes.every(r => r.left >= -1 && r.right <= 321), `Date fields fit 320px: ${JSON.stringify(dateLayout)}`);
    const actionLayout = await browser.evaluate(`(()=>{
      const price=document.querySelector('[data-testid="cart-item-price"]'), container=price.closest('.spot').getBoundingClientRect();
      const stepper=price.nextElementSibling.getBoundingClientRect(), amount=price.getBoundingClientRect();
      return { price:price.textContent, inside:[stepper,amount].every(box=>box.left>=container.left&&box.right<=container.right) };
    })()`);
    assert.deepEqual(actionLayout, { price:"£100.00", inside:true }, "The entire price and duration controls fit inside the cart card at 320px");
    let shot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(out, "cart-320-date-editor.png"), Buffer.from(shot.data, "base64"));
    await until(`document.querySelector('[data-cart-date-save]')?.disabled===false`, 'Current dates pass availability before submission');
    await browser.evaluate(`window.__delayDateSave=true;document.querySelector('[data-cart-date-save]').click()`);
    await until(`!!window.__releaseDateSave`, 'Date edit reaches the guarded basket write');
    await browser.evaluate(`window.dispatchEvent(new Event('fixture:pause'))`);
    await until(`document.body.innerText.includes('Checkout is paused. Your basket is saved.')`, 'The open date editor receives checkout pause');
    await browser.evaluate(`window.__releaseDateSave()`);
    await until(`window.__canCommitDateSave!==undefined`, 'The queued date write evaluates the latest state');
    assert.equal(await browser.evaluate(`window.__canCommitDateSave`), false, 'A paused checkout blocks a queued browser date edit');
    const title = "Sony FX3 cinema camera";
    await browser.evaluate(`document.querySelector('button[aria-label="Remove ${title}"]')?.click()`);
    await until(`document.body.innerText.includes('Sony 24–70mm f/2.8 G Master lens')`, "remove item updates the basket");
    assert.equal(await browser.evaluate(`document.body.innerText.includes('Sony FX3 cinema camera')`), false, "Remove action removes only the selected synthetic item");
    await browser.evaluate(`window.scrollTo(0,document.documentElement.scrollHeight)`); await wait(100);
    shot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(out, "cart-320-summary-bottom.png"), Buffer.from(shot.data, "base64"));
    assert.equal(await browser.evaluate(`document.documentElement.scrollWidth<=320`), true, "Summary and lower actions remain within the phone width");
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?minimum=2`});
    await until(`window.__cartLines?.[0]?.minimumRentalDays===2&&!!document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Remove one rental day"]')`, 'The two-day-minimum cart fixture loads');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Remove one rental day"]').disabled`), true, 'A two-day item cannot be shortened to one day');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?nanlite=1`});
    await until(`window.__cartLines?.[0]?.title==='Nanlite Forza 300 lighting kit'&&document.querySelector('[data-testid="cart-duration-preview"]')?.innerText.includes('Add one more day for £24.50 more')`, 'A Nanlite two-day cart receives the same server-quoted three-day offer');
    const nanliteOffer=await browser.evaluate(`document.querySelector('[data-testid="cart-duration-preview"]').innerText`);
    assert.match(nanliteOffer,/Add one more day for £24\.50 more[\s\S]*£94\.50[\s\S]*Save £10\.50 compared with three daily rates/i,`The Nanlite offer uses its own quoted 3-day price: ${nanliteOffer}`);
    console.log(`PASS synthetic cart browser: 320/390/430/768/1280px geometry and loaded synthetic camera/lens photos (including SmartImage fallback), scrolling, visible phone checkout action, date-only edits, item removal, and no exact-time controls. No Convex, auth or payment calls. Screenshots: ${out}`);
  } finally {
    if (browser) browser.close();
    if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill();
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
    await browserClosed;
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
