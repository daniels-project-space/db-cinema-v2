import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { assertGuestBasketCheckoutParity } from "../shared/guestBasketCheckoutParity";
import { queueOwnerNotification } from "./lib/adminPush";

type Line = { key:string; listingId:string; start:string; end:string; pickupTime?:string; returnTime?:string; offerType?:string };
type Snapshot = { items:Line[]; promo:string|null; membership:{tier:string;intro:"trial"|"credit"|"none"}|null };
type Command = {type:"add";line:Line}|{type:"remove";key:string}|{type:"replace";items:Line[]}|{type:"promo";promo:string|null}|{type:"membership";membership:Snapshot["membership"]}|{type:"clear"}|{type:"restore"}|{type:"bootstrap"|"commit";snapshot:Snapshot}|{type:"recover";source:"legacy"|"server";fingerprint:string;snapshot:Snapshot};
const empty = ():Snapshot => ({items:[],promo:null,membership:null});
async function hash(value:string) { const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,"0")).join(""); }
async function owner(capability:string) { if(!/^[a-f0-9]{64}$/.test(capability))throw Error("Invalid basket capability.");return hash(`dbc-guest-snapshot-v1:${capability}`); }
function date(value:unknown) { if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const time=Date.parse(`${value}T00:00:00Z`);return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value; }
function line(value:any):Line {
  if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(key=>!["key","listingId","start","end","pickupTime","returnTime","offerType"].includes(key))||typeof value.key!=="string"||!value.key.length||value.key.length>250||typeof value.listingId!=="string"||!value.listingId.length||value.listingId.length>100||!date(value.start)||!date(value.end)||value.end<value.start||Date.parse(value.end)-Date.parse(value.start)>365*86400000)throw Error("Invalid basket line.");
  for(const field of ["pickupTime","returnTime"])if(value[field]!==undefined&&(typeof value[field]!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value[field])))throw Error("Invalid basket time.");
  if(value.offerType!==undefined&&value.offerType!=="checkout-accessory-v1")throw Error("Invalid basket offer.");
  return {key:value.key,listingId:value.listingId,start:value.start,end:value.end,...(value.pickupTime===undefined?{}:{pickupTime:value.pickupTime}),...(value.returnTime===undefined?{}:{returnTime:value.returnTime}),...(value.offerType===undefined?{}:{offerType:value.offerType})};
}
function apply(snapshot:Snapshot,command:Command):Snapshot {
  if(!command||typeof command!=="object"||Array.isArray(command))throw Error("Invalid basket command.");
  switch(command.type){
    case "add": {if(Object.keys(command).length!==2)throw Error("Invalid basket command.");const next=line(command.line);if(snapshot.items.length>=100||snapshot.items.some(item=>item.key===next.key))throw Error("Basket item already exists or basket is full.");return {...snapshot,items:[...snapshot.items,next]};}
    case "remove": {if(Object.keys(command).length!==2||typeof command.key!=="string"||!snapshot.items.some(item=>item.key===command.key))throw Error("Basket item no longer exists.");return {...snapshot,items:snapshot.items.filter(item=>item.key!==command.key)};}
    case "replace": {if(Object.keys(command).length!==2||!Array.isArray(command.items)||command.items.length>100)throw Error("Invalid basket replacement.");const items=command.items.map(line);if(new Set(items.map(item=>item.key)).size!==items.length)throw Error("Duplicate basket key.");return {...snapshot,items};}
    case "promo": {if(Object.keys(command).length!==2||command.promo!==null&&(typeof command.promo!=="string"||!command.promo.trim()||command.promo.length>64))throw Error("Invalid basket promotion.");return {...snapshot,promo:command.promo};}
    case "membership": {const member=command.membership;if(Object.keys(command).length!==2||member!==null&&(!member||typeof member!=="object"||Array.isArray(member)||Object.keys(member).sort().join(",")!=="intro,tier"||typeof member.tier!=="string"||!member.tier.trim()||member.tier.length>50||!["trial","credit","none"].includes(member.intro)))throw Error("Invalid basket membership.");return {...snapshot,membership:member===null?null:{tier:member.tier,intro:member.intro}};}
    case "clear": if(Object.keys(command).length!==1)throw Error("Invalid basket command.");return empty();
    case "restore": if(Object.keys(command).length!==1)throw Error("Invalid basket command.");return {...snapshot,membership:null};
    case "recover": {
      if(Object.keys(command).sort().join(",")!=="fingerprint,snapshot,source,type"||!["legacy","server"].includes(command.source)||typeof command.fingerprint!=="string"||!/^[a-f0-9]{64}$/.test(command.fingerprint)||!command.snapshot||command.snapshot.membership!==null)throw Error("Invalid basket recovery.");
      const recovered=apply(empty(),{type:"commit",snapshot:command.snapshot});
      if(command.source==="server"&&JSON.stringify(recovered)!==JSON.stringify({...snapshot,membership:null}))throw Error("Your server basket changed. Review it again.");
      return recovered;
    }
    case "bootstrap":
    case "commit": {if(Object.keys(command).length!==2||!command.snapshot||typeof command.snapshot!=="object"||Object.keys(command.snapshot).sort().join(",")!=="items,membership,promo")throw Error("Invalid basket command.");return apply(apply(apply(empty(),{type:"replace",items:command.snapshot.items}),{type:"promo",promo:command.snapshot.promo}),{type:"membership",membership:command.snapshot.membership});}
    default: throw Error("Invalid basket command.");
  }
}
async function current(ctx:any,capabilityHash:string){const rows=await ctx.db.query("guest_basket_snapshots").withIndex("by_capability",(index:any)=>index.eq("capabilityHash",capabilityHash)).take(2);if(rows.length>1)throw Error("Basket snapshot needs review.");return rows[0]??null;}
export async function readSnapshot(ctx:any,capability:string,options?:{requireNoLease?:boolean}){const row=await current(ctx,await owner(capability));if(options?.requireNoLease&&row?.checkoutLease)throw Error("Checkout is in progress for this basket.");return row&&row.expiresAt>Date.now()?{revision:row.revision,fingerprint:row.fingerprint,snapshot:row.snapshot,...(row.lastCheckoutResolution?.resolvedRevision===row.revision?{checkoutResolution:{sessionId:row.lastCheckoutResolution.sessionId,outcome:row.lastCheckoutResolution.outcome,resolvedRevision:row.revision}}:{})}:null;}
export const read=internalQuery({args:{capability:v.string()},handler:async(ctx,args)=>readSnapshot(ctx,args.capability)});
export async function initializeSnapshot(ctx:any,args:{capability:string}){
  const capabilityHash=await owner(args.capability);
  if(await current(ctx,capabilityHash))throw Error("Basket capability was already used. Start a new basket session.");
  const snapshot=empty(),fingerprint=await hash(JSON.stringify(snapshot)),now=Date.now();
  await ctx.db.insert("guest_basket_snapshots",{capabilityHash,revision:0,fingerprint,snapshot,lastRequestId:"",lastExpectedRevision:-1,lastCommandHash:"",updatedAt:now,expiresAt:now+30*86400000});
  return {revision:0,fingerprint,snapshot};
}
export const initialize=internalMutation({args:{capability:v.string()},handler:async(ctx,args)=>initializeSnapshot(ctx,args)});
export async function executeSnapshot(ctx:any,args:{capability:string;expectedRevision:number;requestId:string;command:any}, expiresAt?:number){
  const capabilityHash=await owner(args.capability);
  if(!Number.isSafeInteger(args.expectedRevision)||args.expectedRevision<0||args.expectedRevision>=Number.MAX_SAFE_INTEGER||!/^[A-Za-z0-9_-]{16,100}$/.test(args.requestId))throw Error("Invalid basket revision.");
  const row=await current(ctx,capabilityHash);if(!row||row.expiresAt<=Date.now())throw Error("Basket capability unavailable or expired. Start a new basket session.");
  if(row.migratedTo)throw Error("This guest basket was transferred to an account.");
  if(row.checkoutLease)throw Error("Checkout is in progress for this basket.");
  const commandHash=await hash(JSON.stringify(args.command));
  if(row?.lastRequestId===args.requestId){if(row.lastExpectedRevision!==args.expectedRevision||row.lastCommandHash!==commandHash)throw Error("Basket request does not match its previous attempt.");return {revision:row.revision,fingerprint:row.fingerprint,snapshot:row.snapshot};}
  if((row?.revision??0)!==args.expectedRevision)throw Error("Your basket changed in another session. Refresh and try again.");
  if(args.command?.type==="recover"&&args.command.fingerprint!==row.fingerprint)throw Error("Your basket changed in another session. Refresh and try again.");
  if(args.command?.type==="bootstrap"&&row.revision!==0)throw Error("This basket was already started.");
  const snapshot=apply(row.snapshot,args.command),fingerprint=await hash(JSON.stringify(snapshot)),now=Date.now();
  const next={revision:args.expectedRevision+1,fingerprint,snapshot,lastRequestId:args.requestId,lastExpectedRevision:args.expectedRevision,lastCommandHash:commandHash,updatedAt:now,expiresAt:Math.min(now+30*86400000,expiresAt??Number.MAX_SAFE_INTEGER)};
  await ctx.db.patch(row._id,next);
  return {revision:next.revision,fingerprint,snapshot};
}
export const execute=internalMutation({args:{capability:v.string(),expectedRevision:v.number(),requestId:v.string(),command:v.any()},handler:async(ctx,args)=>executeSnapshot(ctx,args)});

export async function transferGuestSnapshot(ctx:any,args:{sourceCapability:string;targetCapability:string;sourceRevision:number;sourceFingerprint:string;targetRevision:number;targetFingerprint:string;requestId:string}){
  if(!Number.isSafeInteger(args.sourceRevision)||args.sourceRevision<0||!Number.isSafeInteger(args.targetRevision)||args.targetRevision<0||!/^[a-f0-9]{64}$/.test(args.sourceFingerprint)||!/^[a-f0-9]{64}$/.test(args.targetFingerprint)||!/^[A-Za-z0-9_-]{16,100}$/.test(args.requestId))throw Error("Invalid basket transfer.");
  const sourceHash=await owner(args.sourceCapability),targetHash=await owner(args.targetCapability);
  if(sourceHash===targetHash)throw Error("Invalid basket transfer.");
  const source=await current(ctx,sourceHash),target=await current(ctx,targetHash),now=Date.now();
  if(!source||!target||source.expiresAt<=now||target.expiresAt<=now)throw Error("Basket unavailable or expired.");
  if(source.migratedTo){const prior=source.migratedTo;if(prior.targetHash!==targetHash||prior.requestId!==args.requestId||prior.sourceRevision!==args.sourceRevision||prior.sourceFingerprint!==args.sourceFingerprint||prior.targetRevision!==args.targetRevision||prior.targetFingerprint!==args.targetFingerprint)throw Error("This guest basket was already transferred.");return {outcome:"already_transferred" as const};}
  if(source.checkoutLease)throw Error("Checkout is in progress for this basket.");
  if(source.revision!==args.sourceRevision||source.fingerprint!==args.sourceFingerprint||target.revision!==args.targetRevision||target.fingerprint!==args.targetFingerprint)throw Error("A basket changed. Review both versions again.");
  const result=await executeSnapshot(ctx,{capability:args.targetCapability,expectedRevision:target.revision,requestId:args.requestId,command:{type:"recover",source:"legacy",fingerprint:target.fingerprint,snapshot:{...source.snapshot,membership:null}}});
  await ctx.db.patch(source._id,{migratedTo:{targetHash,requestId:args.requestId,sourceRevision:args.sourceRevision,sourceFingerprint:args.sourceFingerprint,targetRevision:args.targetRevision,targetFingerprint:args.targetFingerprint}});
  return {outcome:"transferred" as const,basket:result};
}

export async function reserveCheckoutSnapshot(ctx:any,args:{capability:string;expectedRevision:number;fingerprint:string;leaseId:string;checkout:any;authoritativeTotalPence:number}){
  if(!Number.isSafeInteger(args.expectedRevision)||args.expectedRevision<0||!/^[a-f0-9]{64}$/.test(args.fingerprint)||!/^[A-Za-z0-9_-]{16,100}$/.test(args.leaseId))throw Error("Invalid basket checkout reservation.");
  const row=await current(ctx,await owner(args.capability));
  if(!row||row.expiresAt<=Date.now())throw Error("Basket capability unavailable or expired.");
  if(row.migratedTo)throw Error("This guest basket was transferred to an account.");
  assertGuestBasketCheckoutParity(row.snapshot,args.checkout,args.authoritativeTotalPence);
  if(row.checkoutLease){
    if(row.checkoutLease.id===args.leaseId&&row.checkoutLease.revision===args.expectedRevision&&row.checkoutLease.fingerprint===args.fingerprint)return {revision:row.revision,fingerprint:row.fingerprint,snapshot:row.snapshot,generation:row.checkoutLease.generation};
    throw Error("Checkout is in progress for this basket.");
  }
  // The cutover may have changed after an action began. Preserve exact
  // existing reservations for recovery, but fence new leases in this shared
  // guest/account transaction before any write or scheduled cleanup.
  if(process.env.GUEST_BASKET_CHECKOUT_ENABLED!=="true")throw Error("Basket checkout is unavailable. Refresh and try again.");
  if(row.revision!==args.expectedRevision||row.fingerprint!==args.fingerprint)throw Error("Your basket changed in another session. Refresh and try again.");
  const generation=(row.checkoutLeaseGeneration??0)+1;
  if(!Number.isSafeInteger(generation))throw Error("Basket checkout reservation unavailable.");
  await ctx.db.patch(row._id,{checkoutLeaseGeneration:generation,checkoutLease:{id:args.leaseId,generation,revision:row.revision,fingerprint:row.fingerprint}});
  await ctx.scheduler.runAfter(120_000,(internal as any).guestBasketSnapshot.releaseUnboundLease,{snapshotId:row._id,leaseId:args.leaseId,generation});
  return {revision:row.revision,fingerprint:row.fingerprint,snapshot:row.snapshot,generation};
}
export const reserveValidatedCheckout=internalMutation({args:{capability:v.string(),expectedRevision:v.number(),fingerprint:v.string(),leaseId:v.string(),checkout:v.any(),authoritativeTotalPence:v.number()},handler:async(ctx,args)=>reserveCheckoutSnapshot(ctx,args)});

export const releaseUnboundLease=internalMutation({args:{snapshotId:v.id("guest_basket_snapshots"),leaseId:v.string(),generation:v.number()},handler:async(ctx,args)=>{
  const row=await ctx.db.get(args.snapshotId),lease=row?.checkoutLease;
  if(!lease||lease.id!==args.leaseId||lease.generation!==args.generation||lease.bookingId||lease.sessionId)return {released:false};
  await ctx.db.patch(row._id,{checkoutLease:undefined});return {released:true};
}});

export async function bindPendingBookingInTransaction(ctx:any,args:{capability:string;leaseId:string;generation:number;bookingId:any}){
  const row=await current(ctx,await owner(args.capability));
  const lease=row?.checkoutLease,booking=await ctx.db.get(args.bookingId);
  if(!lease||lease.id!==args.leaseId||lease.generation!==args.generation||lease.revision!==row.revision||lease.fingerprint!==row.fingerprint||!booking||booking.status!=="pending_payment"||booking.stripeCheckoutSessionId||!Number.isSafeInteger(booking.checkoutExpectedAmountPence))throw Error("Basket booking binding unavailable.");
  if(lease.bookingId&&lease.bookingId!==args.bookingId||lease.sessionId||booking.basketLeaseId&&booking.basketLeaseId!==lease.id||booking.basketLeaseGeneration!==undefined&&booking.basketLeaseGeneration!==lease.generation||booking.basketLeaseFingerprint&&booking.basketLeaseFingerprint!==lease.fingerprint)throw Error("Basket is bound to another checkout.");
  const membership=booking.membershipCheckoutId?await ctx.db.get(booking.membershipCheckoutId):null;
  if(booking.membershipCheckoutId&&!membership)throw Error("Basket membership needs review.");
  assertGuestBasketCheckoutParity(row.snapshot,{items:booking.lineItems.map((item:any)=>({listingId:String(item.listingId),start:item.start,end:item.end,qty:item.qty,pickupTime:item.pickupTime??undefined,returnTime:item.returnTime??undefined,...(item.checkoutAccessoryOffer?{offerType:"checkout-accessory-v1"}:{})})),promoCode:booking.promoCode,selectedMembership:membership?{tier:membership.tier,intro:membership.intro}:undefined,expectedTotalDue:booking.checkoutExpectedAmountPence!/100},booking.checkoutExpectedAmountPence!);
  await ctx.db.patch(args.bookingId,{basketLeaseId:lease.id,basketLeaseGeneration:lease.generation,basketLeaseFingerprint:lease.fingerprint});
  await ctx.db.patch(row._id,{checkoutLease:{...lease,bookingId:args.bookingId}});
}
export const bindPendingBooking=internalMutation({args:{capability:v.string(),leaseId:v.string(),generation:v.number(),bookingId:v.id("bookings")},handler:async(ctx,args)=>bindPendingBookingInTransaction(ctx,args)});

export async function assertExistingBookingLease(ctx:any,booking:any,basketLease?:{capability:string;leaseId:string;generation?:number}){
  if(!basketLease){if(booking.basketLeaseId||booking.basketLeaseFingerprint||booking.basketLeaseGeneration!==undefined)throw Error("This checkout belongs to another basket session.");return;}
  const row=await current(ctx,await owner(basketLease.capability)),lease=row?.checkoutLease;
  if(!lease||lease.id!==basketLease.leaseId||basketLease.generation!==undefined&&basketLease.generation!==lease.generation||lease.bookingId!==booking._id||lease.revision!==row.revision||lease.fingerprint!==row.fingerprint||booking.basketLeaseId!==lease.id||booking.basketLeaseGeneration!==lease.generation||booking.basketLeaseFingerprint!==lease.fingerprint||lease.sessionId&&lease.sessionId!==booking.stripeCheckoutSessionId)throw Error("This checkout belongs to another basket session.");
}

export async function bindCheckoutForBookingInTransaction(ctx:any,booking:any,sessionId:string){
  if(!booking.basketLeaseId&&!booking.basketLeaseFingerprint&&booking.basketLeaseGeneration===undefined)return;
  if(!booking.basketLeaseId||!booking.basketLeaseFingerprint||!/^cs_(?:test|live)_[A-Za-z0-9_]+$/.test(sessionId))throw Error("Basket checkout binding unavailable.");
  const rows=await ctx.db.query("guest_basket_snapshots").withIndex("by_checkout_booking",(index:any)=>index.eq("checkoutLease.bookingId",booking._id)).take(2);
  const row=rows.length===1?rows[0]:null,lease=row?.checkoutLease;
  if(!lease||lease.id!==booking.basketLeaseId||lease.generation!==booking.basketLeaseGeneration||lease.fingerprint!==booking.basketLeaseFingerprint||lease.revision!==row.revision||lease.fingerprint!==row.fingerprint||lease.sessionId&&lease.sessionId!==sessionId)throw Error("Basket checkout binding unavailable.");
  if(!lease.sessionId)await ctx.db.patch(row._id,{checkoutLease:{...lease,sessionId}});
}

export const bindCheckout=internalMutation({args:{capability:v.string(),leaseId:v.string(),bookingId:v.id("bookings"),sessionId:v.string()},handler:async(ctx,args)=>{
  if(!/^[A-Za-z0-9_-]{16,100}$/.test(args.leaseId)||!/^cs_(?:test|live)_[A-Za-z0-9_]+$/.test(args.sessionId))throw Error("Invalid basket checkout binding.");
  const row=await current(ctx,await owner(args.capability));
  const lease=row?.checkoutLease,booking=await ctx.db.get(args.bookingId);
  if(!lease||lease.id!==args.leaseId||lease.revision!==row.revision||lease.fingerprint!==row.fingerprint||!booking||booking.basketLeaseId!==lease.id||booking.basketLeaseGeneration!==lease.generation||booking.basketLeaseFingerprint!==lease.fingerprint||booking.stripeCheckoutSessionId!==args.sessionId)throw Error("Basket checkout binding unavailable.");
  if(lease.bookingId&&lease.bookingId!==args.bookingId||lease.sessionId&&lease.sessionId!==args.sessionId)throw Error("Basket is bound to another checkout.");
  if(lease.bookingId===args.bookingId&&lease.sessionId===args.sessionId)return;
  await ctx.db.patch(row._id,{checkoutLease:{...lease,bookingId:args.bookingId,sessionId:args.sessionId}});
}});

export const reconcileCheckout=internalMutation({args:{capability:v.string(),leaseId:v.string(),bookingId:v.id("bookings"),sessionId:v.string()},handler:async(ctx,args)=>{
  const row=await current(ctx,await owner(args.capability));
  if(!row)throw Error("Basket checkout binding unavailable.");
  const previous=row.lastCheckoutResolution;
  if(previous?.id===args.leaseId&&previous.bookingId===args.bookingId&&previous.sessionId===args.sessionId)return {outcome:previous.outcome};
  const lease=row.checkoutLease,booking=await ctx.db.get(args.bookingId);
  if(!lease||lease.id!==args.leaseId||lease.bookingId!==args.bookingId||lease.sessionId!==args.sessionId||lease.revision!==row.revision||lease.fingerprint!==row.fingerprint||!booking||booking.basketLeaseId!==lease.id||booking.basketLeaseGeneration!==lease.generation||booking.basketLeaseFingerprint!==lease.fingerprint||booking.stripeCheckoutSessionId!==args.sessionId)throw Error("Basket checkout binding unavailable.");
  const paid=typeof booking.checkoutPaidAt==="number"&&(booking.checkoutPaymentStatus==="paid"||booking.checkoutPaymentStatus==="no_payment_required");
  const expired=booking.status==="cancelled"&&typeof booking.checkoutExpiredAt==="number"&&!booking.checkoutPaidAt&&!booking.checkoutPaymentStatus&&!booking.stripePaymentIntentId;
  if(!paid&&!expired)throw Error("Checkout needs payment reconciliation.");
  const outcome:"paid"|"expired"=paid?"paid":"expired";
  const resolution={id:args.leaseId,bookingId:args.bookingId,sessionId:args.sessionId,outcome,resolvedRevision:row.revision+(paid?1:0)};
  await ctx.db.patch(args.bookingId,{basketReconciliation:{leaseId:args.leaseId,sessionId:args.sessionId,outcome}});
  if(expired){await ctx.db.patch(row._id,{checkoutLease:undefined,lastCheckoutResolution:resolution});return {outcome};}
  if(row.revision>=Number.MAX_SAFE_INTEGER)throw Error("Basket revision unavailable.");
  const snapshot=empty(),fingerprint=await hash(JSON.stringify(snapshot));
  await ctx.db.patch(row._id,{snapshot,fingerprint,revision:row.revision+1,lastRequestId:"",lastExpectedRevision:-1,lastCommandHash:"",checkoutLease:undefined,lastCheckoutResolution:resolution,updatedAt:Date.now()});
  return {outcome};
}});

export const reconcileBooking=internalMutation({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
  const booking=await ctx.db.get(bookingId);
  if(!booking?.basketLeaseId&&!booking?.basketLeaseFingerprint&&booking?.basketLeaseGeneration===undefined)return {outcome:"not_applicable"};
  if(!booking?.basketLeaseId||!booking.basketLeaseFingerprint)throw Error("Basket checkout binding unavailable.");
  const rows=await ctx.db.query("guest_basket_snapshots").withIndex("by_checkout_booking",index=>index.eq("checkoutLease.bookingId",bookingId)).take(2);
  if(!rows.length){
    const receipt=booking.basketReconciliation;
    if(receipt?.leaseId===booking.basketLeaseId&&receipt.sessionId===(booking.stripeCheckoutSessionId??""))return {outcome:"already_resolved"};
    throw Error("Basket checkout recovery needs review.");
  }
  const row=rows.length===1?rows[0]:null,lease=row?.checkoutLease;
  if(!lease||lease.id!==booking.basketLeaseId||lease.generation!==booking.basketLeaseGeneration||lease.fingerprint!==booking.basketLeaseFingerprint||lease.revision!==row.revision||lease.fingerprint!==row.fingerprint||lease.sessionId!==(booking.stripeCheckoutSessionId??undefined))throw Error("Basket checkout binding unavailable.");
  const paid=typeof booking.checkoutPaidAt==="number"&&(booking.checkoutPaymentStatus==="paid"||booking.checkoutPaymentStatus==="no_payment_required");
  const expired=booking.status==="cancelled"&&typeof booking.checkoutExpiredAt==="number"&&!booking.checkoutPaidAt&&!booking.checkoutPaymentStatus&&!booking.stripePaymentIntentId;
  if(!paid&&!expired)throw Error("Checkout needs payment reconciliation.");
  const outcome:"paid"|"expired"=paid?"paid":"expired";
  const resolution={id:lease.id,bookingId,sessionId:lease.sessionId??"",outcome,resolvedRevision:row.revision+(paid?1:0)};
  await ctx.db.patch(bookingId,{basketReconciliation:{leaseId:lease.id,sessionId:lease.sessionId??"",outcome}});
  if(expired){await ctx.db.patch(row._id,{checkoutLease:undefined,lastCheckoutResolution:resolution});return {outcome};}
  if(row.revision>=Number.MAX_SAFE_INTEGER)throw Error("Basket revision unavailable.");
  const snapshot=empty(),fingerprint=await hash(JSON.stringify(snapshot));
  await ctx.db.patch(row._id,{snapshot,fingerprint,revision:row.revision+1,lastRequestId:"",lastExpectedRevision:-1,lastCommandHash:"",checkoutLease:undefined,lastCheckoutResolution:resolution,updatedAt:Date.now()});
  return {outcome};
}});

export const recoverBooking=internalAction({args:{bookingId:v.id("bookings"),attempt:v.number()},handler:async(ctx,args)=>{
  try { await ctx.runMutation((internal as any).guestBasketSnapshot.reconcileBooking,{bookingId:args.bookingId}); }
  catch { const delays=[5_000,30_000,120_000,600_000,3_600_000]; if(Number.isSafeInteger(args.attempt)&&args.attempt>=0&&args.attempt<delays.length)await ctx.scheduler.runAfter(delays[args.attempt],(internal as any).guestBasketSnapshot.recoverBooking,{bookingId:args.bookingId,attempt:args.attempt+1}); else await ctx.scheduler.runAfter(0,(internal as any).guestBasketSnapshot.alertRecovery,{bookingId:args.bookingId}); }
}});

export const alertRecovery=internalMutation({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
  const booking=await ctx.db.get(bookingId);
  if(!booking?.basketLeaseId)return;
  const rows=await ctx.db.query("guest_basket_snapshots").withIndex("by_checkout_booking",index=>index.eq("checkoutLease.bookingId",bookingId)).take(2);
  if(!rows.length){
    const receipt=booking.basketReconciliation;
    if(receipt?.leaseId===booking.basketLeaseId&&receipt.sessionId===(booking.stripeCheckoutSessionId??""))return;
  }
  await queueOwnerNotification(ctx,{eventKey:`basket-checkout-recovery:${bookingId}`,kind:"checkout_failure",bookingId,title:"Basket needs review",body:"A checkout finished but its basket could not be reconciled. Check the payment before retrying."});
}});
