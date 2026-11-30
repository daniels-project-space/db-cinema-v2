import { v } from "convex/values";
import { internalAction, internalQuery } from "./_generated/server";
import { internalMutation } from "./fencedMutations";
import { wrapStockReleaseDatabase } from "./lib/stockReleaseWriteFence";
import { internal } from "./_generated/api";
import { swapAuthorityAvailable } from "./lib/rentalSwapAuthority";
import { queueOwnerNotification } from "./lib/adminPush";
import { postRentalMessage } from "./lib/rentalChat";
import { rentalOwnedByAccount } from "./lib/rentalAccount";
import { queueRmv2Sync } from "./lib/rmv2SyncQueue";
import { bookingStockLines, rentalWindow } from "../shared/rentalWindow";
import { stockTimePrecision } from "./lib/stockWindows";
import { assertRentalAllocation } from "./lib/rentalAllocation";
import { reserveSwapBasketStock, reserveSwapStock } from "./lib/rentalSwapStock";
import { storedBookingComponents } from "./lib/bookingComponentAllocation";

const item = v.object({ itemId:v.string(), start:v.number(), returnAt:v.number(), quantity:v.number() });
const operation = v.union(v.literal("acquire"),v.literal("beginExecution"),v.literal("releasePrepared"));
const reason = v.union(v.literal("withdrawn_before_execution"),v.literal("renter_declined_before_execution"),v.literal("abandoned_before_execution"));

function canonicalRequest(value:any):any {
  if(Array.isArray(value))return value.map(canonicalRequest);
  if(value&&typeof value==="object")return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonicalRequest(value[key])]));
  return value;
}

function sameRequest(left:any,right:any):boolean {
  return JSON.stringify(canonicalRequest(left))===JSON.stringify(canonicalRequest(right));
}

function swapCardDuePence(swap:any):number|null {
  const delta=swap?.quote?.deltaPence,credit=swap?.creditAppliedPence??0;
  if(!Number.isSafeInteger(delta)||!Number.isSafeInteger(credit)||credit<0||credit>Math.max(0,delta))return null;
  const due=Math.max(0,delta-credit);
  return swap.cardDuePence===undefined||swap.cardDuePence===due?due:null;
}

function safeToRelease(swap:any) {
  const expiredUnpaidSession=!swap?.sessionId||swap.expiredSessionEvidence?.sessionId===swap.sessionId&&swap.expiredSessionEvidence?.status==="expired"&&swap.expiredSessionEvidence?.paymentStatus==="unpaid"&&Number.isSafeInteger(swap.expiredSessionEvidence?.checkedAt)&&Number.isSafeInteger(swap.expiredSessionEvidence?.expiresAt);
  const failedUnpaidSession=swap?.asyncPaymentFailureEvidence?.sessionId===swap?.sessionId&&swap.asyncPaymentFailureEvidence?.sessionStatus==="complete"&&swap.asyncPaymentFailureEvidence?.paymentStatus==="unpaid"&&!!swap.asyncPaymentFailureEvidence?.paymentIntentId&&swap.asyncPaymentFailureEvidence?.paymentIntentStatus==="canceled"&&swap.asyncPaymentFailureEvidence?.amountPence===swapCardDuePence(swap)&&swap.asyncPaymentFailureEvidence?.amountReceivedPence===0&&swap.asyncPaymentFailureEvidence?.currency==="gbp"&&Number.isSafeInteger(swap.asyncPaymentFailureEvidence?.checkedAt);
  return swap && ["withdrawn", "declined", "expired"].includes(swap.status) && (expiredUnpaidSession||failedUnpaidSession) && !swap.paymentIntentId && !swap.refundJobId && !swap.stockAppliedAt && !swap.compensationStartedAt && !swap.compensationReceipt;
}

async function notifyStockReview(ctx:any,row:any,releaseConfirmed=false) {
  const swap=await ctx.db.get(row.swapId);
  if(swap)await queueOwnerNotification(ctx,{eventKey:`swap-stock-review:${row._id}`,kind:"checkout_failure",accountId:swap.accountId,bookingId:swap.bookingId,title:"Equipment stock needs review",body:releaseConfirmed?"The manager released the compensated swap claim, but the original rental changed. Check verification and stock before changing the rental.":"The original stock request could not be confirmed. Check its outcome before changing the rental or releasing stock."});
}

export async function releaseClosedClaim(ctx:any, swap:any) {
  ctx={...ctx,db:wrapStockReleaseDatabase(ctx.db)};
  if (!swap || !["withdrawn", "declined", "expired"].includes(swap.status)) return;
  const find=(kind:string)=>ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",swap._id).eq("operation",kind)).unique();
  const acquire=await find("acquire");
  if (!acquire) return;
  if (acquire.state==="capacity_conflict") {
    const execution=await find("beginExecution");
    if (!safeToRelease(swap) || execution) { await notifyStockReview(ctx,acquire); return; }
    const booking=swap.bookingId?await ctx.db.get(swap.bookingId):null;
    if (booking?.activeItemSwapId===swap._id) {
      const reservations=await ctx.db.query("reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",booking._id)).collect();
      for (const reservation of reservations) if (reservation.status==="hold"&&reservation.externalRef===`swap:${swap._id}`) await ctx.db.patch(reservation._id,{status:"cancelled"});
      await ctx.db.patch(booking._id,{activeItemSwapId:undefined});
    }
    return;
  }
  if (acquire.state!=="confirmed" || !acquire.receipt?.requestId || !acquire.receipt?.fingerprint) return;
  if (!safeToRelease(swap) || await find("beginExecution")) { await notifyStockReview(ctx,acquire); return; }
  if (await find("releasePrepared")) return;
  const now=Date.now();
  const reason=swap.status==="withdrawn"?"withdrawn_before_execution":swap.status==="declined"?"renter_declined_before_execution":"abandoned_before_execution";
  await ctx.db.insert("swap_stock_operations",{swapId:swap._id,operation:"releasePrepared",request:{operation:"releasePrepared",args:{id:acquire.receipt.requestId,fingerprint:acquire.receipt.fingerprint,reason}},state:"pending",createdAt:now,updatedAt:now,reconcileAfter:now,reconcileAttempts:0});
}

export async function queueCompensatedRelease(ctx:any,swapId:any) {
  ctx={...ctx,db:wrapStockReleaseDatabase(ctx.db)};
  const existing=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",swapId).eq("operation","releaseCompensated")).unique();
  if(existing)return existing._id;
  const now=Date.now();
  return ctx.db.insert("swap_stock_operations",{swapId,operation:"releaseCompensated",request:{operation:"releaseCompensated",args:null},state:"pending",createdAt:now,updatedAt:now,reconcileAfter:now,reconcileAttempts:0});
}

async function compensatedRequest(ctx:any,swapId:any) {
  const swap=await ctx.db.get(swapId),booking=swap?await ctx.db.get(swap.bookingId):null;
  const currentLines=booking?bookingStockLines(booking):[];
  const originalStillMatches=swap?.changes?.length?swap.changes.every((change:any)=>sameRequest(currentLines[change.lineIndex],change.oldLine)):sameRequest(currentLines[swap?.lineIndex],swap?.oldLine);
  if(!swap||swap.status!=="refunded"||!swap.acceptedAt||swap.quote.deltaPence<=0||swapCardDuePence(swap)===null||swapCardDuePence(swap)!==swap.compensationReceipt?.amountPence||swapCardDuePence(swap)===0||swap.stockAppliedAt||swap.refundJobId||!swap.compensationStartedAt||swap.compensationReceipt?.status!=="succeeded"||swap.compensationReceipt.paymentIntentId!==swap.paymentIntentId||swap.compensationReceipt.attemptedAt!==swap.compensationStartedAt||!swap.compensationReceipt.stripeRefundId||!booking||booking.status!=="confirmed"||booking.activeItemSwapId!==swapId||booking.cancellationDecision||booking.returnDecision||!originalStillMatches)throw Error("The compensated rental needs review before releasing stock.");
  if(await ctx.db.query("swap_stock_applied_receipts").withIndex("by_swap",(q:any)=>q.eq("swapId",swapId)).unique())throw Error("The equipment change was applied and cannot be released as compensated.");
  if(booking.rmv2SyncStatus!=="delivered"||!Number.isSafeInteger(booking.rmv2Revision)||booking.rmv2Revision<1||booking.rmv2DeliveredRevision!==booking.rmv2Revision)return null;
  await assertStockExecution(ctx,swapId,true);
  const claim=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",swapId).eq("operation","acquire")).unique();
  const execution=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",swapId).eq("operation","beginExecution")).unique();
  const reservations=await ctx.db.query("reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",booking._id)).collect();
  if(reservations.some((row:any)=>row.status==="active"||row.status==="hold"&&row.externalRef!==`swap:${swapId}`))throw Error("The original rental stock needs review.");
  await assertRentalAllocation(ctx,booking,reservations);
  const windows=[];
  for(const row of reservations.filter((row:any)=>row.source==="site"&&row.status==="confirmed")){
    const unit=await ctx.db.get(row.inventoryUnitId);
    if(!unit?.rmv2ItemId||row.endExclusive!==true||row.turnaroundBufferMinutes!==60||!Number.isSafeInteger(row.start)||!Number.isSafeInteger(row.end)||row.end<=row.start||!Number.isSafeInteger(row.qty)||row.qty<1)throw Error("The original manager stock mapping needs review.");
    windows.push({itemId:unit.rmv2ItemId,start:row.start,end:row.end,quantity:row.qty});
  }
  if(!windows.length||windows.length>256)throw Error("The original manager stock mapping needs review.");
  windows.sort((a,b)=>a.itemId.localeCompare(b.itemId)||a.start-b.start||a.end-b.end||a.quantity-b.quantity);
  return {operation:"releaseCompensated",args:{id:claim.receipt.requestId,fingerprint:claim.receipt.fingerprint,executionKey:execution.request.args.executionKey,evidence:{swapId:String(swapId),bookingId:String(booking._id),bookingRevision:booking.rmv2Revision,paymentIntentId:swap.paymentIntentId,refundId:swap.compensationReceipt.stripeRefundId,refundStatus:"succeeded",amountPence:swapCardDuePence(swap),refundAttemptedAt:swap.compensationStartedAt,windows}}};
}

async function finalizeCompensatedRelease(ctx:any,row:any,receipt:any) {
  const now=Date.now();
  if(receipt?.state!=="compensated_released"||typeof receipt.replayed!=="boolean"){
    await ctx.db.patch(row._id,{state:"review",receipt:undefined,leaseToken:undefined,leaseUntil:undefined,reconcileAfter:undefined,updatedAt:now});
    await notifyStockReview(ctx,row,true);
    return "review";
  }
  let current:any;
  try { current=await compensatedRequest(ctx,row.swapId); }
  catch {
    await ctx.db.patch(row._id,{state:"review",receipt,leaseToken:undefined,leaseUntil:undefined,reconcileAfter:undefined,updatedAt:now});
    await notifyStockReview(ctx,row,true);
    return "review";
  }
  if(!current){
    const attempts=(row.reconcileAttempts??0)+1;
    await ctx.db.patch(row._id,{state:"review",receipt,leaseToken:undefined,leaseUntil:undefined,reconcileAttempts:attempts,reconcileAfter:attempts>=16?undefined:now+Math.min(60,2**Math.min(attempts,6))*60000,updatedAt:now});
    if(attempts>=16)await notifyStockReview(ctx,row,true);
    return "pending";
  }
  if(!sameRequest(current,row.request)){
    await ctx.db.patch(row._id,{state:"review",receipt,leaseToken:undefined,leaseUntil:undefined,reconcileAfter:undefined,updatedAt:now});
    await notifyStockReview(ctx,row,true);
    return "review";
  }
  const swap=await ctx.db.get(row.swapId),booking=swap?await ctx.db.get(swap.bookingId):null;
  if(!booking||booking.activeItemSwapId!==row.swapId){
    await ctx.db.patch(row._id,{state:"review",receipt,leaseToken:undefined,leaseUntil:undefined,reconcileAfter:undefined,updatedAt:now});
    await notifyStockReview(ctx,row,true);
    return "review";
  }
  const reservations=await ctx.db.query("reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",booking._id)).collect();
  for(const reservation of reservations)if(reservation.status==="hold"&&reservation.externalRef===`swap:${row.swapId}`)await ctx.db.patch(reservation._id,{status:"cancelled"});
  await ctx.db.patch(booking._id,{activeItemSwapId:undefined});
  await ctx.db.patch(row._id,{state:"confirmed",receipt,leaseToken:undefined,leaseUntil:undefined,reconcileAfter:undefined,updatedAt:now});
  return "confirmed";
}

async function prepareOperation(ctx:any,args:any) {
    const swap=await ctx.db.get(args.swapId);
    if(!swap)throw Error("Swap not found.");
    const find=(kind:"acquire"|"beginExecution"|"releasePrepared")=>ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",args.swapId).eq("operation",kind)).unique();
    const current=await find(args.operation);
    const acquire=await find("acquire");
    let request:any;
    if(args.operation==="acquire"){
      if(args.reason!==undefined||!args.items?.length||args.items.length>64||args.items.some((line:any)=>!line.itemId||line.itemId.length>255||!Number.isSafeInteger(line.start)||!Number.isSafeInteger(line.returnAt)||!Number.isSafeInteger(line.returnAt+3600000)||line.returnAt<=line.start||line.returnAt-line.start>365*86400000||!Number.isSafeInteger(line.quantity)||line.quantity<1||line.quantity>100))throw Error("Invalid stock claim.");
      // Associate the net-new claim with the original booking so Rental
      // Manager can convert it only after that booking's exact new windows
      // have synced. The claim still reserves only the incremental units.
      request={operation:"acquire",args:{requestId:`swap_${args.swapId}`,bookingId:String(swap.bookingId),items:args.items}};
    }else{
      if(args.items!==undefined||!acquire||acquire.state!=="confirmed"||!acquire.receipt?.requestId||!acquire.receipt?.fingerprint)throw Error("A confirmed stock claim is required.");
      const identity={id:acquire.receipt.requestId,fingerprint:acquire.receipt.fingerprint};
      if(args.operation==="beginExecution"){
        if(args.reason!==undefined)throw Error("Unexpected release reason.");
        request={operation:"beginExecution",args:{...identity,executionKey:`swap_execution_${args.swapId}`}};
      }else{
        if(!args.reason)throw Error("A release reason is required.");
        if(!safeToRelease(swap))throw Error("The closed swap has financial activity or needs review before releasing stock.");
        request={operation:"releasePrepared",args:{...identity,reason:args.reason}};
      }
    }
    if(current){
      if(!sameRequest(current.request,request))throw Error("Stock operation identity changed; reconcile before continuing.");
      return current._id;
    }
    if(args.operation==="acquire"&&(swap.sessionId||swap.paymentIntentId||swap.refundJobId||swap.stockAppliedAt||swap.compensationStartedAt))throw Error("Existing financial activity requires stock reconciliation.");
    if(args.operation==="beginExecution"&&swap.quote?.deltaPence>0){
      const cardDue=swapCardDuePence(swap);
      if(cardDue===null)throw Error("The accepted equipment credit allocation needs review.");
      if(cardDue>0&&!swap.paymentIntentId)throw Error("The additional payment must be confirmed before stock execution starts.");
    }
    const allowedStatuses=args.operation==="acquire"?["accepted"]:["accepted","awaiting_payment","refund_pending","refund_compensating","review"];
    if(args.operation!=="releasePrepared"&&!allowedStatuses.includes(swap.status))throw Error("The renter must accept the swap before claiming stock or starting execution.");
    if(args.operation!=="acquire"){
      const other=await find(args.operation==="beginExecution"?"releasePrepared":"beginExecution");
      if(other)throw Error("A conflicting stock operation requires reconciliation.");
    }
    const now=Date.now();
    return ctx.db.insert("swap_stock_operations",{swapId:args.swapId,operation:args.operation,request,state:"pending",createdAt:now,updatedAt:now,reconcileAfter:now,reconcileAttempts:0});
}

async function projectSwapAvailability(ctx:any,booking:any,swap:any) {
  const reservations=await ctx.db.query("reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",booking._id)).collect();
  if(reservations.some((row:any)=>row.status==="hold"&&row.externalRef===`swap:${swap._id}`))return;
  if(swap.changes?.length){
    const originalLines=bookingStockLines(booking),replacements=new Map<number,any|null>();
    for(const change of swap.changes){
      if(!Number.isSafeInteger(change.lineIndex)||change.lineIndex<0||change.lineIndex>=originalLines.length||!sameRequest(originalLines[change.lineIndex],change.oldLine))throw Error("The original equipment booking needs review.");
      replacements.set(change.lineIndex,(change.action??"replace")==="remove"?null:change.newLine);
    }
    const nextLines=originalLines.flatMap((line:any,index:number)=>!replacements.has(index)?[line]:replacements.get(index)===null?[]:[replacements.get(index)]);
    await reserveSwapBasketStock(ctx,booking,originalLines,nextLines,swap._id,swap.expiresAt);
    return;
  }
  const originalLines=bookingStockLines(booking);
  if(!Number.isSafeInteger(swap.lineIndex)||swap.lineIndex<0||swap.lineIndex>=originalLines.length||!sameRequest(originalLines[swap.lineIndex],swap.oldLine))throw Error("The original equipment booking needs review.");
  const nextLines=originalLines.slice();nextLines[swap.lineIndex]=swap.newLine;
  await reserveSwapStock(ctx,booking,swap.oldLine,swap.newLine,nextLines,swap._id,swap.expiresAt);
}

export const prepare = internalMutation({
  args:{swapId:v.id("rental_item_swaps"),operation,items:v.optional(v.array(item)),reason:v.optional(reason)},
  handler:prepareOperation,
});

export const prepareSwapClaim = internalMutation({args:{swapId:v.id("rental_item_swaps")},handler:async(ctx,args)=>{
  const swap=await ctx.db.get(args.swapId);
  if(!swap)throw Error("Swap not found.");
  const existing=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",q=>q.eq("swapId",args.swapId).eq("operation","acquire")).unique();
  if(existing){
    const booking=await ctx.db.get(swap.bookingId),release=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",q=>q.eq("swapId",args.swapId).eq("operation","releasePrepared")).unique(),compensated=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",q=>q.eq("swapId",args.swapId).eq("operation","releaseCompensated")).unique();
    const releaseConfirmed=release?.state==="confirmed"||compensated?.state==="confirmed";
    // Backfill the site-side projection for swaps accepted before this fix. A
    // pending or uncertain manager claim remains unavailable until a proven
    // release or the atomic booking conversion settles it.
    if(existing.state!=="capacity_conflict"&&!releaseConfirmed&&!swap.stockAppliedAt&&swap.status!=="applied"&&booking?.activeItemSwapId===swap._id&&booking.status==="confirmed")await projectSwapAvailability(ctx,booking,swap);
    return existing._id;
  }
  const booking=await ctx.db.get(swap.bookingId);
  if(!booking||booking.activeItemSwapId!==swap._id||booking.status!=="confirmed"||booking.cancellationDecision||booking.returnDecision)throw Error("The original equipment booking needs review.");
  if(swap.changes?.length){
    const originalLines=bookingStockLines(booking),seen=new Set<number>(),replacements=new Map<number,any|null>();
    for(const change of swap.changes){
      const action=change.action??"replace";
      if(!Number.isSafeInteger(change.lineIndex)||change.lineIndex<0||change.lineIndex>=originalLines.length||seen.has(change.lineIndex)||!sameRequest(originalLines[change.lineIndex],change.oldLine)||String(change.oldLine.listingId)!==String(change.oldListingId)||!Number.isSafeInteger(change.oldLine.qty)||change.oldLine.qty<1)throw Error("The original equipment booking needs review.");
      seen.add(change.lineIndex);
      if(action==="remove"){
        if(change.newLine!==null||String(change.newListingId)!==String(change.oldListingId))throw Error("The removed equipment record needs review.");
        replacements.set(change.lineIndex,null);
        continue;
      }
      if(action!=="replace"||!change.newLine||String(change.newLine.listingId)!==String(change.newListingId)||change.oldLine.qty!==change.newLine.qty)throw Error("The replacement equipment record needs review.");
      for(const field of ["start","end","pickupTime","returnTime"] as const)if((change.oldLine[field]??null)!==(change.newLine[field]??null))throw Error("The equipment change must keep its original rental window.");
      const listing:any=await ctx.db.get(change.newListingId);
      if(!listing?.components?.length||!listing.active||listing.suppressed||listing.marketingOnly)throw Error("The equipment stock mapping needs review.");
      replacements.set(change.lineIndex,change.newLine);
    }
    const nextLines=originalLines.flatMap((line:any,index:number)=>!replacements.has(index)?[line]:replacements.get(index)===null?[]:[replacements.get(index)]);
    if(!nextLines.length)throw Error("Use Cancel rental to remove the last item.");
    const precision=await stockTimePrecision(ctx);
    const managerTotals=async(lines:any[])=>{
      const totals=new Map<string,{itemId:string;start:number;returnAt:number;quantity:number}>(),unitIds=new Map<string,string>();
      for(const line of lines){
        const listing:any=await ctx.db.get(line.listingId);
        const components=await storedBookingComponents(ctx,line,booking._id)??listing?.components;
        if(!components?.length||!Number.isSafeInteger(line.qty)||line.qty<1)throw Error("The equipment stock mapping needs review.");
        const window=rentalWindow(line,precision);
        for(const component of components){
          if(!Number.isSafeInteger(component.qty)||component.qty<1)throw Error("The equipment stock mapping needs review.");
          const unit:any=await ctx.db.get(component.inventoryUnitId),itemId=unit?.rmv2ItemId;
          if(typeof itemId!=="string"||!itemId||itemId.length>255||unitIds.has(itemId)&&unitIds.get(itemId)!==String(component.inventoryUnitId))throw Error("The manager stock mapping needs review.");
          unitIds.set(itemId,String(component.inventoryUnitId));
          const key=JSON.stringify([itemId,window.start,window.end]),current=totals.get(key);
          totals.set(key,{itemId,start:window.start,returnAt:window.end,quantity:(current?.quantity??0)+component.qty*line.qty});
        }
      }
      return totals;
    };
    const oldTotals=await managerTotals(originalLines),newTotals=await managerTotals(nextLines);
    const entries=(totals:Map<string,{itemId:string;start:number;returnAt:number;quantity:number}>)=>[...totals.values()].sort((a,b)=>a.itemId.localeCompare(b.itemId)||a.start-b.start||a.returnAt-b.returnAt);
    const items=entries(newTotals).map(line=>({...line,quantity:line.quantity-(oldTotals.get(JSON.stringify([line.itemId,line.start,line.returnAt]))?.quantity??0)})).filter(line=>line.quantity>0);
    if(!items.length){
      if(swap.status!=="accepted"||swap.sessionId||swap.paymentIntentId||swap.refundJobId||swap.stockAppliedAt||swap.compensationStartedAt)throw Error("The equipment settlement needs review.");
      const request={operation:"acquireZero",args:{requestId:`swap_${args.swapId}`,bookingId:String(booking._id),oldItems:entries(oldTotals),newItems:entries(newTotals)}};
      const now=Date.now();return ctx.db.insert("swap_stock_operations",{swapId:args.swapId,operation:"acquire",request,state:"pending",createdAt:now,updatedAt:now,reconcileAfter:now,reconcileAttempts:0});
    }
    // The manager claim is authoritative, while storefront availability reads
    // the local reservations ledger. Project the accepted swap's incremental
    // stock before requesting the remote claim so it is never shown as free.
    await projectSwapAvailability(ctx,booking,swap);
    return prepareOperation(ctx,{swapId:args.swapId,operation:"acquire",items});
  }
  const originalLines=bookingStockLines(booking);
  if(!Number.isSafeInteger(swap.lineIndex)||swap.lineIndex<0||swap.lineIndex>=originalLines.length||!sameRequest(originalLines[swap.lineIndex],swap.oldLine))throw Error("The original equipment booking needs review.");
  const previous=await ctx.db.get(swap.oldListingId), next=await ctx.db.get(swap.newListingId);
  const previousComponents=await storedBookingComponents(ctx,swap.oldLine,booking._id)??previous?.components, nextComponents=await storedBookingComponents(ctx,swap.newLine,booking._id)??next?.components;
  if(!previousComponents?.length||!nextComponents?.length||String(swap.oldLine?.listingId)!==String(swap.oldListingId)||String(swap.newLine?.listingId)!==String(swap.newListingId)||!Number.isSafeInteger(swap.oldLine?.qty)||swap.oldLine.qty<1||swap.oldLine.qty!==swap.newLine?.qty)throw Error("The equipment stock mapping needs review.");
  for(const field of ["start","end","pickupTime","returnTime"] as const)if((swap.oldLine?.[field]??null)!==(swap.newLine?.[field]??null))throw Error("The equipment change must keep its original rental window.");
  const totals=async(components:any[])=>{
    const result=new Map<string,number>(),unitIds=new Map<string,string>();
    for(const component of components){
      if(!Number.isSafeInteger(component.qty)||component.qty<1)throw Error("The equipment stock mapping needs review.");
      const unit:any=await ctx.db.get(component.inventoryUnitId),id=unit?.rmv2ItemId;
      if(typeof id!=="string"||!id||id.length>255||unitIds.has(id)&&unitIds.get(id)!==String(component.inventoryUnitId))throw Error("The manager stock mapping needs review.");
      unitIds.set(id,String(component.inventoryUnitId));result.set(id,(result.get(id)??0)+component.qty*swap.oldLine.qty);
    }
    return {result,unitIds};
  };
  const old=await totals(previousComponents),replacement=await totals(nextComponents);
  for(const [id,unit] of replacement.unitIds)if(old.unitIds.has(id)&&old.unitIds.get(id)!==unit)throw Error("The manager stock mapping needs review.");
  const precision=await stockTimePrecision(ctx);
  const window=rentalWindow(swap.newLine,precision);
  const items=[...replacement.result].map(([itemId,quantity])=>({itemId,start:window.start,returnAt:window.end,quantity:quantity-(old.result.get(itemId)??0)})).filter(line=>line.quantity>0).sort((a,b)=>a.itemId.localeCompare(b.itemId));
  if(!items.length){
    if(swap.status!=="accepted"||swap.sessionId||swap.paymentIntentId||swap.refundJobId||swap.stockAppliedAt||swap.compensationStartedAt)throw Error("The equipment settlement needs review.");
    const managerTotals=async(lines:any[])=>{
      const totals=new Map<string,{itemId:string;start:number;returnAt:number;quantity:number}>(),unitIds=new Map<string,string>();
      for(const line of lines){
        const listing:any=await ctx.db.get(line.listingId);
        const components=await storedBookingComponents(ctx,line,booking._id)??listing?.components;
        if(!components?.length||!Number.isSafeInteger(line.qty)||line.qty<1)throw Error("The equipment stock mapping needs review.");
        const lineWindow=rentalWindow(line,precision);
        for(const component of components){
          if(!Number.isSafeInteger(component.qty)||component.qty<1)throw Error("The equipment stock mapping needs review.");
          const unit:any=await ctx.db.get(component.inventoryUnitId),itemId=unit?.rmv2ItemId;
          if(typeof itemId!=="string"||!itemId||itemId.length>255||unitIds.has(itemId)&&unitIds.get(itemId)!==String(component.inventoryUnitId))throw Error("The manager stock mapping needs review.");
          unitIds.set(itemId,String(component.inventoryUnitId));
          const key=JSON.stringify([itemId,lineWindow.start,lineWindow.end]),current=totals.get(key);
          totals.set(key,{itemId,start:lineWindow.start,returnAt:lineWindow.end,quantity:(current?.quantity??0)+component.qty*line.qty});
        }
      }
      return [...totals.values()].sort((a,b)=>a.itemId.localeCompare(b.itemId)||a.start-b.start||a.returnAt-b.returnAt);
    };
    const nextLines=originalLines.slice();
    nextLines[swap.lineIndex]=swap.newLine;
    const oldItems=await managerTotals(originalLines);
    const newItems=await managerTotals(nextLines);
    const request={operation:"acquireZero",args:{requestId:`swap_${args.swapId}`,bookingId:String(booking._id),oldItems,newItems}};
    const now=Date.now();return ctx.db.insert("swap_stock_operations",{swapId:args.swapId,operation:"acquire",request,state:"pending",createdAt:now,updatedAt:now,reconcileAfter:now,reconcileAttempts:0});
  }
  await projectSwapAvailability(ctx,booking,swap);
  return prepareOperation(ctx,{swapId:args.swapId,operation:"acquire",items});
}});

export async function assertStockExecution(ctx:any,swapId:any,allowCapacityConflict=false) {
  const claim=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",swapId).eq("operation","acquire")).unique();
  const execution=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",swapId).eq("operation","beginExecution")).unique();
  const release=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",swapId).eq("operation","releasePrepared")).unique();
  const executionConfirmed=execution?.state==="confirmed"&&execution.receipt?.state==="execution_started";
  const executionRejectedForCapacity=allowCapacityConflict&&execution?.state==="capacity_conflict"&&execution.receipt?.state==="capacity_conflict";
  if(claim?.state!=="confirmed"||!execution||!(executionConfirmed||executionRejectedForCapacity)||release||!claim.receipt?.requestId||!claim.receipt?.fingerprint||execution.request?.args?.id!==claim.receipt.requestId||execution.request?.args?.fingerprint!==claim.receipt.fingerprint||execution.request?.args?.executionKey!==`swap_execution_${swapId}`)throw Error("The equipment stock execution is not confirmed.");
}

export async function assertStockPrepared(ctx:any,swapId:any) {
  const claim=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",swapId).eq("operation","acquire")).unique();
  const execution=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",swapId).eq("operation","beginExecution")).unique();
  const release=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",(q:any)=>q.eq("swapId",swapId).eq("operation","releasePrepared")).unique();
  if(claim?.state!=="confirmed"||claim.receipt?.state!=="prepared"||!claim.receipt.requestId||!claim.receipt.fingerprint||execution||release)throw Error("The equipment stock reservation is not confirmed before payment.");
  return claim;
}

export const read = internalQuery({args:{id:v.id("swap_stock_operations")},handler:async(ctx,args)=>ctx.db.get(args.id)});

export const stagedConversionReceipt = internalQuery({args:{swapId:v.id("rental_item_swaps")},handler:async(ctx,{swapId})=>{
  const swap=await ctx.db.get(swapId),receipt=await ctx.db.query("swap_stock_applied_receipts").withIndex("by_swap",q=>q.eq("swapId",swapId)).unique();
  const booking=swap?await ctx.db.get(swap.bookingId):null;
  if(!swap||swap.quote.deltaPence>=0||!swap.stockAppliedAt||!swap.refundJobId||!booking||booking.activeItemSwapId!==swapId||!receipt||receipt.bookingId!==booking._id||receipt.appliedAt!==swap.stockAppliedAt)throw Error("The staged equipment conversion needs review.");
  await assertStockExecution(ctx,swapId);
  return {swapId:String(receipt.swapId),bookingId:String(receipt.bookingId),bookingRevision:receipt.bookingRevision,managerRequestId:receipt.managerRequestId,fingerprint:receipt.fingerprint,executionKey:receipt.executionKey,appliedAt:receipt.appliedAt,windows:receipt.windows.map(window=>({...window,reservationId:String(window.reservationId),inventoryUnitId:String(window.inventoryUnitId)}))};
}});

export const lease = internalMutation({
  args:{id:v.id("swap_stock_operations"),token:v.string()},
  handler:async(ctx,args)=>{
    const row=await ctx.db.get(args.id);
    if(!row)throw Error("Stock operation not found.");
    if(row.state!=="pending")return {status:row.state};
    if(row.operation==="releasePrepared"){
      const swap=await ctx.db.get(row.swapId);
      const execution=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",q=>q.eq("swapId",row.swapId).eq("operation","beginExecution")).unique();
      if(!safeToRelease(swap)||execution){await ctx.db.patch(row._id,{state:"review",leaseToken:undefined,leaseUntil:undefined,reconcileAfter:undefined,updatedAt:Date.now()});await notifyStockReview(ctx,row);return {status:"review"};}
    }
    const now=Date.now();
    if(row.leaseUntil&&row.leaseUntil>now)return {status:"busy"};
    let request=row.request;
    if(row.operation==="releaseCompensated"){
      try{
        const current=await compensatedRequest(ctx,row.swapId);
        if(!current){await ctx.db.patch(row._id,{reconcileAfter:now+60000,updatedAt:now});return {status:"waiting_for_sync"};}
        if(request.args!==null&&!sameRequest(request,current))throw Error("The original stock release evidence changed.");
        request=current;
      }catch(error){await ctx.db.patch(row._id,{state:"review",leaseToken:undefined,leaseUntil:undefined,reconcileAfter:request.args?now:undefined,reconcileError:(error instanceof Error?error.message:"Stock evidence could not be checked.").slice(0,240),updatedAt:now});await notifyStockReview(ctx,row);return {status:"review"};}
    }
    await ctx.db.patch(row._id,{request,leaseToken:args.token,leaseUntil:now+60000,reconcileAfter:now+60000,updatedAt:now});
    return {status:"leased",request};
  },
});

export const releaseLease = internalMutation({
  args:{id:v.id("swap_stock_operations"),token:v.string()},
  handler:async(ctx,args)=>{
    const row=await ctx.db.get(args.id);
    if(row?.state==="pending"&&row.leaseToken===args.token){
      const now=Date.now(),attempts=(row.reconcileAttempts??0)+1;
      await ctx.db.patch(row._id,{state:attempts>=8?"review":"pending",leaseToken:undefined,leaseUntil:undefined,reconcileAttempts:attempts,reconcileAfter:attempts>=8?(row.operation==="releaseCompensated"&&row.request.args?now:undefined):now+Math.min(60,2**attempts)*60000,updatedAt:now});
      if(attempts>=8)await notifyStockReview(ctx,row);
    }
  },
});

export const record = internalMutation({
  args:{id:v.id("swap_stock_operations"),token:v.string(),request:v.any(),receipt:v.any()},
  handler:async(ctx,args)=>{
    const row=await ctx.db.get(args.id);
    if(!row||!sameRequest(row.request,args.request))throw Error("Stock operation identity changed.");
    if(row.state!=="pending")return row.state;
    if(row.leaseToken!==args.token)return "stale";
    const receipt=args.receipt;
    if(["acquire","beginExecution"].includes(row.operation)&&receipt?.state==="capacity_conflict"){
      await ctx.db.patch(row._id,{state:"capacity_conflict",receipt:{state:"capacity_conflict"},leaseToken:undefined,leaseUntil:undefined,reconcileAfter:undefined,reconcileError:"capacity_conflict",updatedAt:Date.now()});
      if(row.operation==="acquire"){
        const swap=await ctx.db.get(row.swapId);
        if(swap){
          const booking=await ctx.db.get(swap.bookingId),account=await ctx.db.get(swap.accountId);
          const noSettlement= !swap.sessionId&&!swap.paymentIntentId&&!swap.refundJobId&&!swap.stockAppliedAt&&!swap.compensationStartedAt&&!swap.compensationReceipt&&(!swap.paymentSessionState||swap.paymentSessionState==="not_started");
          const unpaidConflict=noSettlement&&["awaiting_acceptance","accepted"].includes(swap.status)&&booking?.activeItemSwapId===swap._id&&booking.status==="confirmed"&&!booking.cancellationDecision&&!booking.returnDecision;
          const prePaymentConflict=unpaidConflict&&account&&account.blockedAt==null&&await rentalOwnedByAccount(ctx,booking,account);
          if(prePaymentConflict){
            const now=Date.now(),closed={...swap,status:"expired",paymentSessionState:"closed",reconcileAfter:undefined,reconcileError:"shared_stock_capacity_conflict",updatedAt:now};
            await ctx.db.patch(swap._id,{status:"expired",paymentSessionState:"closed",reconcileAfter:undefined,reconcileError:"shared_stock_capacity_conflict",updatedAt:now});
            await releaseClosedClaim(ctx,closed);
            await queueRmv2Sync(ctx,booking._id);
            await postRentalMessage(ctx,{accountId:account._id,bookingId:booking._id,sender:"system",text:"That equipment change could not go ahead because the requested stock is unavailable for those dates. No payment was taken and no refund was issued. Your original kit and rental dates remain unchanged. Message us if you would like another option.",meta:{kind:"rental_item_swap_unavailable",swapId:swap._id}});
            await queueOwnerNotification(ctx,{eventKey:`swap-unavailable:${swap._id}`,kind:"checkout_failure",accountId:account._id,bookingId:booking._id,title:"Equipment change unavailable",body:"The manager confirmed that the requested stock is unavailable. The unpaid change was closed and the original rental remains unchanged."});
          }else if(unpaidConflict){
            await queueOwnerNotification(ctx,{eventKey:`swap-unavailable-owner-review:${swap._id}`,kind:"checkout_failure",bookingId:booking._id,title:"Equipment change needs a contact check",body:"The requested stock is unavailable. The unpaid change remains locked because its rental account could not be confirmed. Check the original rental before contacting the renter."});
          }else if(booking?.activeItemSwapId===swap._id && !["withdrawn","declined","expired"].includes(swap.status)){
            await queueOwnerNotification(ctx,{eventKey:`swap-unavailable-settlement-review:${swap._id}`,kind:"checkout_failure",bookingId:booking._id,title:"Equipment change needs payment review",body:"The requested stock is unavailable, but payment or the rental state is unresolved. The change remains locked; check its settlement before releasing stock or contacting the renter."});
          }
        }
        if(swap&&["withdrawn","declined","expired"].includes(swap.status))await releaseClosedClaim(ctx,swap);
      }
      return "capacity_conflict";
    }
    const expected=row.operation==="acquire"?"prepared":row.operation==="beginExecution"?"execution_started":row.operation==="releaseCompensated"?"compensated_released":"released";
    if(!receipt||receipt.state!==expected||typeof receipt.replayed!=="boolean"||(row.operation==="acquire"&&(typeof receipt.requestId!=="string"||typeof receipt.fingerprint!=="string"))){
      await ctx.db.patch(row._id,{state:"review",leaseToken:undefined,leaseUntil:undefined,reconcileAfter:undefined,updatedAt:Date.now()});
      await notifyStockReview(ctx,row);
      return "review";
    }
    if(row.operation==="releaseCompensated"){
      return finalizeCompensatedRelease(ctx,row,receipt);
    }
    if(row.operation==="releasePrepared"){
      const swap=await ctx.db.get(row.swapId);
      const execution=await ctx.db.query("swap_stock_operations").withIndex("by_swap_operation",q=>q.eq("swapId",row.swapId).eq("operation","beginExecution")).unique();
      if(!swap||!safeToRelease(swap)||execution){await ctx.db.patch(row._id,{state:"review",receipt,leaseToken:undefined,leaseUntil:undefined,reconcileAfter:undefined,updatedAt:Date.now()});await notifyStockReview(ctx,row);return "review";}
      const booking=swap.bookingId?await ctx.db.get(swap.bookingId):null;
      if(booking?.activeItemSwapId===row.swapId){
        const reservations=await ctx.db.query("reservations").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).collect();
        for(const reservation of reservations)if(reservation.status==="hold"&&reservation.externalRef===`swap:${row.swapId}`)await ctx.db.patch(reservation._id,{status:"cancelled"});
        await ctx.db.patch(booking._id,{activeItemSwapId:undefined});
      }
    }
    await ctx.db.patch(row._id,{state:"confirmed",receipt,leaseToken:undefined,leaseUntil:undefined,reconcileAfter:undefined,updatedAt:Date.now()});
    if(row.operation==="acquire")await releaseClosedClaim(ctx,await ctx.db.get(row.swapId));
    return "confirmed";
  },
});

export const due = internalQuery({args:{},handler:async(ctx)=>ctx.db.query("swap_stock_operations").withIndex("by_state_due",q=>q.eq("state","pending").gte("reconcileAfter",0).lte("reconcileAfter",Date.now())).take(20)});
export const reviewDue = internalQuery({args:{},handler:async(ctx)=>ctx.db.query("swap_stock_operations").withIndex("by_state_due",q=>q.eq("state","review").gte("reconcileAfter",0).lte("reconcileAfter",Date.now())).take(20)});
export const recordReviewCheck = internalMutation({args:{id:v.id("swap_stock_operations"),request:v.any(),result:v.any(),expectedDue:v.number(),expectedAttempts:v.number()},handler:async(ctx,args)=>{
  const row=await ctx.db.get(args.id);
  if(!row||row.state!=="review"||row.operation!=="releaseCompensated"||row.reconcileAfter!==args.expectedDue||(row.reconcileAttempts??0)!==args.expectedAttempts||!row.request.args||!sameRequest(row.request.args,args.request.args))return;
  const attempts=(row.reconcileAttempts??0)+1,now=Date.now();
  const savedReceipt=row.receipt;
  if(savedReceipt&& (savedReceipt.state!=="compensated_released"||typeof savedReceipt.replayed!=="boolean"||args.result?.status!=="confirmed"||!sameRequest(savedReceipt,args.result.result)))return;
  if(savedReceipt||args.result?.status==="confirmed"&&args.result.result?.state==="compensated_released"&&typeof args.result.result?.replayed==="boolean"){
    return finalizeCompensatedRelease(ctx,row,savedReceipt??args.result.result);
  }else await ctx.db.patch(row._id,{reconcileAttempts:attempts,reconcileAfter:attempts>=16?undefined:now+Math.min(60,2**Math.min(attempts,6))*60000,updatedAt:now});
}});
export const checkReview = internalAction({args:{id:v.id("swap_stock_operations")},handler:async(ctx,args):Promise<void>=>{
  const row=await ctx.runQuery(internal.swapStockOperations.read,{id:args.id});
  if(!row||row.state!=="review"||row.operation!=="releaseCompensated"||!row.request.args||typeof row.reconcileAfter!=="number"||row.reconcileAfter>Date.now())return;
  const request={operation:"checkCompensatedRelease" as const,args:row.request.args};
  let result:any;
  if(row.receipt?.state==="compensated_released"&&typeof row.receipt.replayed==="boolean")result={status:"confirmed",result:row.receipt};
  else if(row.receipt)return;
  else try{result=await ctx.runAction(internal.sharedStockBridge.send,{request});}
  catch{result={status:"unavailable"};}
  await ctx.runMutation(internal.swapStockOperations.recordReviewCheck,{id:args.id,request,result,expectedDue:row.reconcileAfter,expectedAttempts:row.reconcileAttempts??0});
}});

export const reconcile = internalAction({args:{},handler:async(ctx):Promise<void>=>{
  if(!swapAuthorityAvailable()||process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL!=="true")return;
  const rows=await ctx.runQuery(internal.swapStockOperations.due,{});
  for(const row of rows)await ctx.runAction(internal.swapStockOperations.recover,{id:row._id}).catch(()=>undefined);
  const reviews=await ctx.runQuery(internal.swapStockOperations.reviewDue,{});
  for(const row of reviews)await ctx.runAction(internal.swapStockOperations.checkReview,{id:row._id}).catch(()=>undefined);
}});

export const recover = internalAction({
  args:{id:v.id("swap_stock_operations")},
  handler:async(ctx,args):Promise<{status:string}>=>{
    const token=crypto.randomUUID();
    const lease=await ctx.runMutation(internal.swapStockOperations.lease,{id:args.id,token});
    if(lease.status!=="leased")return {status:lease.status};
    try{
      const result=await ctx.runAction(internal.sharedStockBridge.send,{request:lease.request});
      if(result.status==="capacity_conflict"&&["acquire","beginExecution"].includes(lease.request.operation)){
        const status=await ctx.runMutation(internal.swapStockOperations.record,{id:args.id,token,request:lease.request,receipt:{state:"capacity_conflict"}});
        return {status};
      }
      if(result.status!=="confirmed")return {status:result.status};
      const status=await ctx.runMutation(internal.swapStockOperations.record,{id:args.id,token,request:lease.request,receipt:result.result});
      return {status};
    }finally{
      await ctx.runMutation(internal.swapStockOperations.releaseLease,{id:args.id,token});
    }
  },
});
