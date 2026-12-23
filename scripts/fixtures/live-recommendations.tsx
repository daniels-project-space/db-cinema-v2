/** Browser-only controlled transport. Runs the actual query + actual consumers;
 * no fixture route, hooks or data are shipped with the application. */
import React, {useSyncExternalStore} from 'react';
import {createRoot} from 'react-dom/client';
import {options} from '../../convex/liveRecommendations';
import {forContext} from '../../convex/recommendations';
import {forCart as availabilityForCart, forCartLines as availabilityForCartLines} from '../../convex/availability';
import {quote as rentalQuote} from '../../shared/rentalPricing';
import {rentalPricingDays} from '../../shared/rentalDuration';
import {planCartAdditions} from '../../shared/cartAdditions';
import {Recommendations} from '../../src/components/Recommendations';
import {BotBubble} from '../../src/components/BotBubble';
import {OpenGafferChat} from '../../src/components/gaffer/OpenGafferChat';
import Assemble from '../../src/app/assemble/page';

let version=0,dbVersion=0,mode='recommendations',counter=0;
const listeners=new Set<()=>void>(),records=new Map<string,any>(),tables=new Map<string,any[]>(),cache=new Map<string,any>();
const notify=()=>{version++;for(const f of listeners)f();};
const subscribe=(f:()=>void)=>{listeners.add(f);return()=>listeners.delete(f);};
const put=(table:string,data:any)=>{const row={_id:`${table}-${++counter}`,_creationTime:counter,...data};records.set(row._id,row);tables.set(table,[...(tables.get(table)??[]),row]);return row;};
const unit=(name:string)=>put('inventory_units',{name,quantityOwned:1});
const listing=(id:string,type:string,title:string,extra:any={})=>put('listings',{_id:id,active:true,itemType:type,category:type,title,slug:id,components:[{inventoryUnitId:unit(title)._id,qty:1}],pricing:{daily:20},depositAmount:500,r2Images:['/images/home/maintained-cinema-gear-20261028.webp'],...extra});
const ef=listing('ef-body','camera-body','Blackmagic Pocket 6K + Canon zoom and monitor',{specs:{mount:'EF',coverage:'s35',batteryType:'NP-F570'},inventoryFacts:{owned:true,reviewRequired:false,contents:['Canon EF 24–105mm f/4 L lens','External monitor']}});
const sony=listing('e-body','camera-body','Sony A7 V + wide zoom',{specs:{mount:'E',coverage:'ff',batteryType:'NP-FZ100'},inventoryFacts:{owned:true,reviewRequired:false,contents:['Sony FE 16–35mm f/2.8 GM (original)']}});
const fxBody=listing('fx3-body','camera-body','Sony FX3 Body Kit with Cage and Card',{marketingOnly:false,marketingOnlySource:'rental_manager',demandScore:1,specs:{mount:'E',coverage:'ff'},inventoryFacts:{owned:true,reviewRequired:false,contents:['1 × Sony FX3 camera']}});
listing('fx3-bundle','camera-body','Sony FX3 with 24–70mm GM Lens',{marketingOnly:false,marketingOnlySource:'rental_manager',demandScore:999,specs:{mount:'E',coverage:'ff',includesLens:true},inventoryFacts:{owned:true,reviewRequired:false,contents:['1 × Sony FX3 camera','1 × Sony 24–70mm lens']}});
const plCamera=listing('pl-camera','camera-body','Blackmagic URSA PL Camera',{marketingOnly:false,marketingOnlySource:'rental_manager',specs:{mount:'PL',coverage:'ff'},inventoryFacts:{owned:true,reviewRequired:false,contents:['1 × Blackmagic URSA camera']}});
const remus=listing('remus-45','lens','Blazar Remus 45mm PL Lens',{marketingOnly:false,marketingOnlySource:'rental_manager',specs:{mount:'PL',coverage:'ff',lensFocal:'45'},inventoryFacts:{owned:true,reviewRequired:false,contents:['1 × Blazar Remus 45mm lens']}});
const efLens=listing('ef-prime','lens','Canon EF 50mm prime',{specs:{mount:'EF',coverage:'ff',lensFocal:'50',lensClass:'af'}});
const eLens=listing('e-prime','lens','Sony FE 90mm f/2.8 Macro G OSS',{specs:{mount:'E',coverage:'ff',lensFocal:'90',lensClass:'af'}});
const includedBattery=listing('sony-fx3-battery-kit','camera-body','Sony FX3 body with NP-FZ100 battery',{active:false,specs:{mount:'E',coverage:'ff',batteryType:'NP-FZ100'},inventoryFacts:{owned:true,reviewRequired:false,contents:['Sony NP-FZ100 battery']}});
const spareBattery=listing('np-fz100-spare','battery','Sony NP-FZ100 spare battery',{specs:{batteryType:'NP-FZ100'},inventoryFacts:{owned:true,reviewRequired:false}});
includedBattery.components.push(...spareBattery.components);
const light=listing('key-light','light','Nanlite key light',{demandScore:100});
const spare=listing('spare-light','light','Nanlite fill light',{demandScore:10});
const monitor=listing('monitor','monitor','External monitor');
const bag=listing('carry-bag','accessory','Carry bag');
ef.components.push(...monitor.components);
const now=new Date(),start=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,20)).toISOString().slice(0,10),end=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,21)).toISOString().slice(0,10);
const period={start,end,pickupTime:'10:00',returnTime:'17:00'};
const cartItem=(l:any)=>({listingId:l._id,key:l._id,slug:l.slug,title:l.title,...period,days:2,total:l.pricing.daily*2,perDay:l.pricing.daily,deposit:l.depositAmount});
let basket=[cartItem(ef),cartItem(bag)];
class Rows{
 rows:any[];constructor(table:string){this.rows=[...(tables.get(table)??[])];}
 withIndex(_:string,build:any){const conditions:any[]=[];const q:any={eq:(k:string,v:any)=>{conditions.push([k,v]);return q;}};build?.(q);this.rows=this.rows.filter(r=>conditions.every(([k,v])=>r[k]===v));return this;}
 async *[Symbol.asyncIterator](){yield* this.rows;}
 async collect(){return this.rows;}async first(){return this.rows[0]??null;}async take(n:number){return this.rows.slice(0,n);}order(){return this;}
}
const ctx={db:{get:async(id:any)=>records.get(String(id))??null,query:(table:string)=>new Rows(table)}};
put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',cursor:JSON.stringify({checkedAt:Date.now()}),lastSyncedAt:Date.now()});
let queryDelay=0,extensionUnavailable=false,availabilityVersion=0,changeStockDuringQuote=false,disableListingDuringQuote=false,corruptNextQuote=false,pauseStock=0,stockPaused=false,resumeStock:(()=>void)|null=null,recommendationsFail=false;
let nextQuoteRates: Record<string, number> | null = null;
let lastDiscoveryWindows: any[] = [];
let pauseCartAdd = false, resumeCartAdd: (()=>void) | null = null;
let pauseKitReceipt = false;
async function runFixtureQuery(path:any,args:any){
 // Keep this healthy stock-provider fixture fresh throughout long browser suites.
 const stockState = tables.get('rmv2_sync_state')?.[0];
 if (stockState) { const now = Date.now(); stockState.cursor = JSON.stringify({ checkedAt: now }); stockState.lastSyncedAt = now; }
 if (String(path) === 'liveRecommendations.options') lastDiscoveryWindows = args.groups.map((group:any) => ({start:group.start,end:group.end}));
 if (String(path) === 'settings.get') return {rentalCheckoutEnabled:true,checkoutEnabled:true};
 if (String(path) === 'catalog.getListingBySlug') return records.get(String(args.slug)) ?? null;
 const isLineStock = String(path) === 'availability.forCartLines';
 if ((String(path) === 'availability.forCart' || isLineStock) && extensionUnavailable &&
   args.items.some((item:any) => item.end > Date.parse(end + 'T00:00:00Z'))) {
   const lines = args.items.map(() => ({available:0,demanded:1,ok:false}));
   const grouped = Object.fromEntries(args.items.map((item:any,index:number) => [String(item.listingId),lines[index]]));
   return isLineStock ? {grouped,lines} : grouped;
 }
 const handler = String(path) === 'liveRecommendations.options' ? (options as any).handler
   : String(path) === 'recommendations.forContext' ? (forContext as any).handler
   : String(path) === 'availability.forCart' ? (availabilityForCart as any).handler
   : isLineStock ? (availabilityForCartLines as any).handler : null;
 if(!handler)throw Error('Unexpected fixture query '+String(path));
 if (recommendationsFail && String(path) === 'liveRecommendations.options') throw Error('Fixture recommendation connection failure');
 return handler(ctx,args);
}
export function useFixtureQuery(path:any,args:any,collectErrors=false){
 useSyncExternalStore(subscribe,()=>version,()=>version);
 return readFixtureQuery(path,args,collectErrors);
}
function readFixtureQuery(path:any,args:any,collectErrors=false){
 if(args==='skip')return undefined;
 const versionKey=String(path).startsWith('availability.forCart')?availabilityVersion:dbVersion;
 const key=String(path)+JSON.stringify(args)+':'+versionKey;
 if(!cache.has(key)){
  cache.set(key,{value:undefined});
  Promise.resolve(runFixtureQuery(path,args)).then(value=>new Promise(resolve=>setTimeout(()=>resolve(value),queryDelay))).then(value=>{cache.set(key,{value});notify();}).catch(error=>{cache.set(key,{value:error});notify();});
 }
 const value = cache.get(key).value;
 if (value instanceof Error && !collectErrors) throw value;
 return value;
}
export function useFixtureQueries(requests:Record<string,{query:any;args:any}>){
 useSyncExternalStore(subscribe,()=>version,()=>version);
 return Object.fromEntries(Object.entries(requests).map(([name,{query,args}])=>[name,readFixtureQuery(query,args,true)]));
}
export function useFixtureConvex(){return {query:async(path:any,args:any)=>{if(String(path).startsWith('availability.forCart')&&pauseStock>0&&--pauseStock===0){stockPaused=true;await new Promise<void>(resolve=>{resumeStock=resolve;});stockPaused=false;}return runFixtureQuery(path,args);}};}
export function useFixtureAction(path:any){
 if(String(path)!=='checkout.priceQuote')throw Error('Unexpected fixture action '+String(path));
 return async(args:any)=>{
  if (nextQuoteRates) {
   for (const [id,daily] of Object.entries(nextQuoteRates)) records.get(id).pricing = { daily };
   nextQuoteRates = null;
  }
  const items=args.items.map((item:any)=>{
   const listing=records.get(String(item.listingId));
   if(!listing)throw Error('Fixture listing disappeared.');
   const days=rentalPricingDays(item.start,item.end,item.pickupTime,item.returnTime);
   const priced=rentalQuote(listing.pricing,days);
   return {listingId:String(item.listingId),start:item.start,end:item.end,...(item.pickupTime?{pickupTime:item.pickupTime}:{}),...(item.returnTime?{returnTime:item.returnTime}:{}),title:listing.title,total:priced.total,dailyRate:priced.perDay};
  });
  if(changeStockDuringQuote){changeStockDuringQuote=false;extensionUnavailable=true;}
  if(disableListingDuringQuote){disableListingDuringQuote=false;records.get('key-light').active=false;}
  if(corruptNextQuote && items.length){corruptNextQuote=false;items[0].listingId='wrong-listing';}
  return {items};
 };
}
export function useFixtureCart(){
 useSyncExternalStore(subscribe,()=>version,()=>version);
 const addMany=(items:any[])=>{const plan=planCartAdditions(basket,items);if(!plan.ok)return false;basket=[...basket,...plan.lines];notify();return true;};
 return {items:basket,add:(item:any)=>addMany([item]),addAsync:async(item:any,isCurrent?:()=>boolean)=>{
  if(pauseCartAdd){pauseCartAdd=false;await new Promise<void>(resolve=>{resumeCartAdd=resolve;});}
  if(isCurrent&&!isCurrent())throw Error('The basket changed before the add.');
  return addMany([item]);
 },addMany,addManyAsync:async(items:any[],isCurrent?:()=>boolean)=>{
  if(pauseCartAdd){pauseCartAdd=false;await new Promise<void>(resolve=>{resumeCartAdd=resolve;});}
  if(isCurrent&&!isCurrent())throw Error('The basket changed before the kit add.');
  const added=addMany(items);
  if(pauseKitReceipt){pauseKitReceipt=false;await new Promise<void>(resolve=>{resumeCartAdd=resolve;});}
  return added;
 },remove:(key:string)=>{basket=basket.filter(i=>i.key!==key);notify();},switchItem:(key:string,item:any)=>{basket=basket.map(i=>i.key===key?{...item,key}:i);notify();}};
}
const card=(l:any)=>({kind:'add',reason:'Original planned choice',item:{...cartItem(l),image:null,itemType:l.itemType,available:true}});
const requestCounts={model:0};const originalFetch=window.fetch;window.fetch=(input:any,args:any)=>String(input)==='/api/assemble'?(requestCounts.model++,Promise.resolve(new Response(JSON.stringify({reply:'Build your kit',stages:mode==='assembly-constraint'||mode==='assembly-constraint-empty'?[{key:'camera',label:'camera',recommendedId:mode==='assembly-constraint-empty'?'':fxBody._id,cameraPreferredId:fxBody._id,cameraConstraint:{model:'fx3',brief:'FX3 camera body only, no lens or gimbal',strict:true,count:1},options:[],note:'Choose your equipment'}]:mode==='assembly-lens-constraint'?[{key:'camera',label:'camera',recommendedId:plCamera._id,cameraConstraint:{model:'',brief:'Blazar Remus 45mm PL lens',strict:false,count:1,requiresLens:true,requestedLens:remus},options:[],note:'Choose your equipment'},{key:'lens',label:'lens',recommendedId:remus._id,briefPreferredId:remus._id,briefConstraint:{tokens:['blazar','remus','45mm','pl']},options:[],note:'Choose your equipment'}]:mode==='assembly-battery-copy'?[{key:'camera',label:'Camera',recommendedId:includedBattery._id,options:[],note:'Choose your equipment'},{key:'battery',label:'Battery',recommendedId:spareBattery._id,options:[],note:'Choose your equipment'}]:['camera','lens','light','monitor'].map(key=>({key,label:key,recommendedId:key==='camera'?ef._id:undefined,options:[],note:'Choose your equipment'})),compatibilityKits:[]})))):String(input)==='/api/bot'?(requestCounts.model++,Promise.resolve(new Response(JSON.stringify({reply:'Here are choices for your kit.',cards:[card(light),card(efLens)]})))):originalFetch(input,args);
(window as any).fixture={
 discoveryWindows:()=>lastDiscoveryWindows,
 counts:requestCounts,
 setQueryDelay:(value:number)=>{queryDelay=value;},
 setRecommendationFailure:(value:boolean)=>{recommendationsFail=value;dbVersion++;notify();},
 clearBasket:()=>{basket=[];notify();},
 spawnLight:()=>{const row=listing('new-light-'+(++counter),'light','New rental light',{demandScore:1000});dbVersion++;notify();return row._id;},
 setMode:(value:string)=>{mode=value;includedBattery.active=value==='assembly-battery-copy';dbVersion++;notify();},
 basket:(id:string)=>{basket=[cartItem(records.get(id)),cartItem(bag)];notify();},
 getBasket:()=>basket,
 pauseCartAdd:()=>{pauseCartAdd=true;},
 pauseKitReceipt:()=>{pauseKitReceipt=true;},
 cartAddPaused:()=>!!resumeCartAdd,
 resumeCartAdd:()=>{resumeCartAdd?.();resumeCartAdd=null;},
 patch:(id:string,patch:any)=>{Object.assign(records.get(id),patch);dbVersion++;notify();},
 hold:(id:string,ms:number)=>{const l=records.get(id);put('reservations',{inventoryUnitId:l.components[0].inventoryUnitId,start:Date.parse(start+'T00:00:00Z'),end:Date.parse(end+'T00:00:00Z'),qty:1,status:'hold',holdExpiresAt:Date.now()+ms});dbVersion++;notify();},
 release:()=>{tables.set('reservations',[]);dbVersion++;notify();},
 reset:()=>{tables.set('reservations',[]);basket=[cartItem(ef),cartItem(bag)];localStorage.clear();includedBattery.active=false;dbVersion++;mode='recommendations';notify();},
 setExtensionUnavailable:(value:boolean)=>{extensionUnavailable=value;availabilityVersion++;notify();},
 changeStockDuringNextQuote:()=>{changeStockDuringQuote=true;},
 disableListingDuringNextQuote:()=>{disableListingDuringQuote=true;},
 corruptNextQuote:()=>{corruptNextQuote=true;},
 changeRatesOnNextQuote:(rates:Record<string,number>)=>{nextQuoteRates=rates;},
 restoreLight:()=>{records.get('key-light').active=true;dbVersion++;notify();},
 pauseNextStockRead:()=>{pauseStock=2;},
 stockReadPaused:()=>stockPaused,
 resumeStockRead:()=>{resumeStock?.();resumeStock=null;},
 changeBasketDuringCheck:(kind:string)=>{const first=cartItem(ef),second=cartItem(bag);basket=kind==='quantity'?[first,second,{...second,key:'second-bag'}]:kind==='date'?[first,{...second,end:new Date(Date.parse(second.end+'T00:00:00Z')+86400000).toISOString().slice(0,10)}]:[first,cartItem(spare)];notify();},
 restoreBasket:()=>{basket=[cartItem(ef),cartItem(bag)];notify();},
 expected:(id:string,days:number)=>{const l=records.get(id);return rentalQuote(l.pricing,days);},
 period:{start,end},
 ids:{ef:ef._id,e:sony._id,light:light._id,spare:spare._id,efLens:efLens._id,eLens:eLens._id},
};
function App(){useSyncExternalStore(subscribe,()=>version,()=>version);return mode.startsWith('assembly')?<Assemble key={mode}/>:mode==='chat'?<><OpenGafferChat/><BotBubble/></>:<Recommendations start={start} end={end} days={2}/>;}
createRoot(document.getElementById('root')!).render(<App/>);
