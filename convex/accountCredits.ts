import {internalQuery,mutation,query,type MutationCtx,type QueryCtx} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import {ConvexError,v} from "convex/values";
import {paginationOptsValidator} from "convex/server";
import {assertAdmin,checkAdminToken} from "./adminAuth";
import {accountForToken,postRentalMessage} from "./lib/rentalChat";
import {availableCreditRows} from "./lib/checkoutCredit";
import {adminSessionMigrationReady,assertAdminScopeSession} from "./adminAccountSessionV2";
import {rentalOwnedByAccount} from "./lib/rentalAccount";
import {hasBlockingRentalOperation} from "./lib/rentalOperationFence";
import {rentalRefundBlocksNewOperation} from "./lib/rentalRefundFence";
import {confirmedRentalRefundPence} from "../shared/rentalRefundSummary";
import {verifiedRentalItemCardAllocation} from "./lib/rentalItemCredits";
import {rentalControlsSnapshot} from "./lib/rentalControlsSnapshot";
async function creditAdminRead(ctx:QueryCtx,token:string):Promise<boolean>{
 if(process.env.ADMIN_SESSION_CREDIT_V2==="enabled"){
  if(!adminSessionMigrationReady())throw Error("Admin session migration is not ready.");
  await assertAdminScopeSession(ctx,token,"payments:read");return true;
 }
 return checkAdminToken(token);
}
async function creditAdminWrite(ctx:MutationCtx,token:string,operation:string):Promise<void>{
 if(process.env.ADMIN_SESSION_CREDIT_V2==="enabled"){
  if(!adminSessionMigrationReady())throw Error("Admin session migration is not ready.");
  await assertAdminScopeSession(ctx,token,"payments:write");
  await ctx.db.insert("admin_audit_log",{at:Date.now(),success:true,limited:false,fn:operation});return;
 }
 await assertAdmin(ctx,token,operation);
}
const YEAR=365*86400000;
function creditDescription(reason:string){
 if(reason.startsWith("admin_grant:"))return reason.slice("admin_grant:".length);
 const type=reason.split(":",1)[0];
 return ({late_cancellation:"Rental cancellation credit",restored_credit:"Previously used credit restored",consented_full_credit:"Rental payment converted to account credit",operator_cancellation_credit:"Cancelled rental · account credit",operator_cancellation_bonus:"Cancelled rental · 30% extra credit"} as Record<string,string>)[type]??reason;
}
const amountPence=(amount:number)=>{const p=Math.round(amount*100);if(!Number.isFinite(amount)||!Number.isSafeInteger(p)||p<=0||p/100!==amount)throw Error("Enter a positive credit amount in pounds and pence.");return p;};
export const grantAdmin=mutation({args:{token:v.string(),accountId:v.id("accounts"),bookingId:v.optional(v.id("bookings")),lineIndex:v.optional(v.number()),expectedSnapshot:v.optional(v.string()),amount:v.number(),requestId:v.string(),expectedRevision:v.number(),reason:v.string()},handler:async(ctx,a)=>{
 await creditAdminWrite(ctx,a.token,"accountCredits.grantAdmin");
 if(!/^[a-zA-Z0-9-]{16,80}$/.test(a.requestId))throw Error("Invalid credit request identity.");
 const pence=amountPence(a.amount),reason=a.reason.trim();if(!reason)throw Error("Enter a reason so the account credit has an audit record.");if(reason.length>500)throw Error("Credit note is too long.");
 const account=await ctx.db.get(a.accountId);if(!account)throw Error("Account no longer exists.");
 if(a.lineIndex!==undefined&&!a.bookingId)throw Error("An item credit must be linked to its rental.");
 const booking=a.bookingId?await ctx.db.get(a.bookingId):null;
 if(a.bookingId&&!await rentalOwnedByAccount(ctx,booking,account))throw Error("Conversation unavailable.");
 const state=await ctx.db.query("admin_credit_grant_states").withIndex("by_account",q=>q.eq("accountId",account._id)).unique(),revision=state?.revision??0;
 const prior=await ctx.db.query("credit_issues").withIndex("by_request",q=>q.eq("requestId",a.requestId)).unique();
 if(prior){const priorLine=prior.lineAllocation,requestedLine=a.lineIndex===undefined?null:booking?.lineItems?.[a.lineIndex];if(prior.accountId!==a.accountId||prior.bookingId!==a.bookingId||prior.amountPence!==pence||prior.reason!==reason||priorLine?.lineIndex!==a.lineIndex||a.lineIndex!==undefined&&(!requestedLine||String(priorLine?.listingId)!==String(requestedLine.listingId)||priorLine?.start!==requestedLine.start||priorLine?.end!==requestedLine.end||priorLine?.qty!==requestedLine.qty))throw Error("This credit request was already used for different particulars.");return {creditId:prior.creditId,amount:prior.amountPence/100,expiresAt:prior.expiresAt,revision,replayed:true};}
 if(!Number.isSafeInteger(a.expectedRevision)||a.expectedRevision!==revision)throw Error("Credits changed in another tab. Review the latest balance, then retry.");
 let lineAllocation:ReturnType<typeof verifiedRentalItemCardAllocation> = null;
 if(a.lineIndex!==undefined){
  if(!booking)throw Error("Conversation unavailable.");
  const refunds=await ctx.db.query("rental_refunds").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).take(101);
  if(refunds.length>100)throw Error("Rental settlement history needs review before issuing an item credit.");
  if(!a.expectedSnapshot||rentalControlsSnapshot(booking,refunds)!==a.expectedSnapshot)throw new ConvexError({
   code:"ITEM_CREDIT_REVIEW_CHANGED",message:"The rental changed after review. Review the current item before issuing credit.",
  });
  if(!["confirmed","active"].includes(booking.status)||hasBlockingRentalOperation(booking))throw Error("The rental changed or has another operation open. Review it before issuing an item credit.");
  const additions=await ctx.db.query("rental_additions").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).take(101);
  const swaps=await ctx.db.query("rental_item_swaps").withIndex("by_booking_status",q=>q.eq("bookingId",booking._id).eq("status","applied")).take(2);
  lineAllocation=verifiedRentalItemCardAllocation(booking,a.lineIndex,additions.length>100||additions.some(row=>row.status==="applied"&&!row.draftReplacement)||swaps.length>0);
  if(!lineAllocation)throw Error("This item has no single verified card payment allocation for an account credit. Review the payment history instead.");
  const issues=await ctx.db.query("credit_issues").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).take(101);
  if(issues.length>100)throw Error("Rental settlement history needs review before issuing an item credit.");
  if(refunds.some(rentalRefundBlocksNewOperation))throw Error("A card refund is still processing. Wait for its result before issuing an item credit.");
  if(issues.some(issue=>!issue.lineAllocation))throw Error("An earlier rental credit has no item allocation. Review the credit and payment history before continuing.");
  const line=booking.lineItems[a.lineIndex];
  if(!line)throw Error("Choose a booked item for this credit.");
  const lineCredits=issues.reduce((sum,issue)=>{
   const allocation=issue.lineAllocation;
   if(!allocation)throw Error("An earlier rental credit has no item allocation. Review the credit and payment history before continuing.");
   if(allocation.lineIndex!==a.lineIndex)return sum;
   if(String(allocation.listingId)!==String(line.listingId)||allocation.start!==line.start||allocation.end!==line.end||allocation.qty!==line.qty)throw Error("An earlier item credit no longer matches this rental line. Review the credit and payment history.");
   return sum+issue.amountPence;
  },0);
  const lineRefunds=refunds.reduce((sum,refund)=>{
   const allocation=refund.lineAllocation;
   if(!allocation)return sum;
   if(allocation.lineIndex!==a.lineIndex)return sum;
   if(String(allocation.listingId)!==String(line.listingId)||allocation.start!==line.start||allocation.end!==line.end||allocation.qty!==line.qty)throw Error("An earlier refund no longer matches this rental line. Review the payment history before issuing credit.");
   return sum+confirmedRentalRefundPence(refund);
  },0);
  if(refunds.some(refund=>!refund.lineAllocation&&confirmedRentalRefundPence(refund)>0))throw Error("Earlier refunds are not itemized. Review the rental refund history before issuing item credit.");
  if(pence>lineAllocation.cardPence-lineCredits-lineRefunds)throw Error("Account credit exceeds this item’s remaining verified card funding.");
  lineAllocation={...lineAllocation,cardPence:pence};
 }
 const now=Date.now(),expiresAt=now+YEAR;
 const creditId=await ctx.db.insert("credits",{accountId:account._id,kind:"earned",currency:"GBP",amount:pence/100,remaining:pence/100,reason:"admin_grant:"+reason,createdAt:now,expiresAt,status:"active"});
 await ctx.db.insert("credit_issues",{requestId:a.requestId,accountId:account._id,creditId,...(a.bookingId?{bookingId:a.bookingId}:{}),amountPence:pence,...(lineAllocation?{lineAllocation}:{}),reason,createdAt:now,expiresAt});
 const nextRevision=revision+1;
 if(state)await ctx.db.patch(state._id,{revision:nextRevision,pendingIssueId:undefined});else await ctx.db.insert("admin_credit_grant_states",{accountId:account._id,revision:nextRevision});
 await ctx.db.insert("account_admin_changes",{accountId:account._id,kind:"credit_grant",before:"",after:"GBP "+(pence/100).toFixed(2),reason,at:now});
 const itemTitle=lineAllocation&&booking?booking.lineItems[a.lineIndex!].title:null;
 await postRentalMessage(ctx,{accountId:account._id,...(lineAllocation&&booking?{bookingId:booking._id}:{}),sender:"system",text:`£${(pence/100).toFixed(2)} account credit${itemTitle?` for ${itemTitle}`:""} has been added to your balance. It is available until ${new Intl.DateTimeFormat("en-GB",{dateStyle:"long",timeZone:"Europe/London"}).format(new Date(expiresAt))} and can be selected at checkout. This is account credit, not a cash refund.`});
 return {creditId,amount:pence/100,expiresAt,revision:nextRevision,replayed:false};
}});
export const rentalItemCreditsForBooking=internalQuery({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
 const issues=await ctx.db.query("credit_issues").withIndex("by_booking",q=>q.eq("bookingId",bookingId)).take(101);
 return {issues:issues.filter(issue=>!!issue.lineAllocation),historyComplete:issues.length<=100};
}});
export const grantStatus=query({args:{token:v.string(),accountId:v.id("accounts"),requestId:v.optional(v.string()),readAttempt:v.optional(v.number())},handler:async(ctx,a)=>{
 if(!await creditAdminRead(ctx,a.token))throw Error("Unauthorized");
 const account=await ctx.db.get(a.accountId);if(!account)throw Error("Account no longer exists.");
 const state=await ctx.db.query("admin_credit_grant_states").withIndex("by_account",q=>q.eq("accountId",account._id)).unique();
 const receipt=a.requestId?await ctx.db.query("credit_issues").withIndex("by_request",q=>q.eq("requestId",a.requestId!)).unique():null;
 if(receipt&&receipt.accountId!==account._id)throw Error("Credit request belongs to another account.");
 const latest=(await ctx.db.query("credit_issues").withIndex("by_account_created",q=>q.eq("accountId",account._id)).order("desc").take(1))[0];
 const available=await availableCreditRows(ctx,account._id);
 const summarize=(row:any)=>row?{id:row._id,requestId:row.requestId,creditId:row.creditId,amount:row.amountPence/100,createdAt:row.createdAt,expiresAt:row.expiresAt}:null;
 return {revision:state?.revision??0,requestId:a.requestId??null,latest:summarize(latest),receipt:summarize(receipt),availablePence:available.reduce((sum:number,row:any)=>sum+row.availablePence,0)};
}});
/** Close an unregistered grant by invalidating its revision atomically.
 * A delayed grant carrying that revision can no longer issue credit.
 */
export const resolveItemCreditAttempt=mutation({
 args:{token:v.string(),accountId:v.id("accounts"),requestId:v.string(),expectedRevision:v.number()},
 handler:async(ctx,a)=>{
  await creditAdminWrite(ctx,a.token,"accountCredits.resolveItemCreditAttempt");
  if(!/^[a-zA-Z0-9-]{16,80}$/.test(a.requestId)||!Number.isSafeInteger(a.expectedRevision)||a.expectedRevision<0)throw Error("Invalid credit recovery request.");
  if(!await ctx.db.get(a.accountId))throw Error("Account no longer exists.");
  const receipt=await ctx.db.query("credit_issues").withIndex("by_request",q=>q.eq("requestId",a.requestId)).unique();
  if(receipt){
   if(receipt.accountId!==a.accountId||!receipt.bookingId||!receipt.lineAllocation)throw Error("Credit request belongs to another operation.");
   return {state:"issued" as const,amount:receipt.amountPence/100};
  }
  const state=await ctx.db.query("admin_credit_grant_states").withIndex("by_account",q=>q.eq("accountId",a.accountId)).unique();
  const revision=state?.revision??0;
  if(revision<a.expectedRevision)throw Error("Credit history needs review.");
  if(revision===a.expectedRevision){
   if(state)await ctx.db.patch(state._id,{revision:revision+1,pendingIssueId:undefined});
   else await ctx.db.insert("admin_credit_grant_states",{accountId:a.accountId,revision:revision+1});
  }
  return {state:"closed" as const};
 }
});
export const adminHistory=query({args:{token:v.string(),accountId:v.id("accounts")},handler:async(ctx,a)=>{
 if(!await creditAdminRead(ctx,a.token))throw Error("Unauthorized");
 const issues=await ctx.db.query("credit_issues").withIndex("by_account_created",q=>q.eq("accountId",a.accountId)).order("desc").take(50);
 const summaryIds=[...new Set(issues.flatMap(row=>row.summaryRequestId?[row.summaryRequestId]:[]))];
 const summaryRows=await Promise.all(summaryIds.map(requestId=>ctx.db.query("credit_issues").withIndex("by_request",q=>q.eq("requestId",requestId)).unique()));
 const summaries=new Map(summaryRows.filter(row=>row&&row.accountId===a.accountId).map(row=>[row!.requestId,row!]));
 const seen=new Set<string>(),result=[];
 for(const issue of issues){
  const summary=issue.summaryRequestId?summaries.get(issue.summaryRequestId):undefined;
  const row=summary&&summary.bookingId===issue.bookingId?summary:issue;
  if(seen.has(row.requestId))continue;
  seen.add(row.requestId);result.push({id:row._id,amount:row.amountPence/100,reason:row.reason,createdAt:row.createdAt,expiresAt:row.expiresAt});
 }
 return result;
}});
async function latestCreditIssue(ctx: QueryCtx, accountId: Id<"accounts">) {
 const [credits, issues] = await Promise.all([
  ctx.db.query("credits").withIndex("by_account", q => q.eq("accountId", accountId)).order("desc").take(1),
  ctx.db.query("credit_issues").withIndex("by_account_created", q => q.eq("accountId", accountId)).order("desc").take(1),
 ]);
 const [credit] = credits;
 const [issue] = issues;
 if (issue && (!credit || issue.createdAt >= credit.createdAt)) {
  return {id: issue._id, amount: issue.amountPence / 100, createdAt: issue.createdAt};
 }
 return credit ? {id: credit._id, amount: credit.amount, createdAt: credit.createdAt} : null;
}

export const balance=query({args:{token:v.string(),refreshAt:v.optional(v.number())},handler:async(ctx,{token})=>{
 const account=await accountForToken(ctx,token);if(!account)throw Error("Sign in to use account credit.");
 const rows=await availableCreditRows(ctx,account._id).catch(()=>null);
 if(!rows)return {accountId:account._id,status:"unavailable" as const,available:null,refundAvailable:null,earnedAvailable:null,nextExpiry:null,recentIssue:null};
 const pence=rows.reduce((sum:number,row:any)=>sum+row.availablePence,0);
 const recentIssue = await latestCreditIssue(ctx, account._id).catch(() => null);
 return {accountId:account._id,status:"available" as const,available:pence/100,refundAvailable:rows.filter((r:any)=>r.kind==="refund").reduce((n:number,r:any)=>n+r.availablePence,0)/100,earnedAvailable:rows.filter((r:any)=>r.kind==="earned").reduce((n:number,r:any)=>n+r.availablePence,0)/100,nextExpiry:rows.find((r:any)=>r.availablePence>0)?.expiresAt??null,recentIssue};
}});

export const history=query({args:{token:v.string(),accountId:v.optional(v.id("accounts")),paginationOpts:paginationOptsValidator,readAttempt:v.optional(v.number())},handler:async(ctx,a)=>{
 const viewer=await accountForToken(ctx,a.token);
 const owner=!viewer&&!!a.accountId&&await creditAdminRead(ctx,a.token);
 const account=owner&&a.accountId?await ctx.db.get(a.accountId):viewer;
 if(!account||a.accountId&&a.accountId!==account._id)throw Error("Unauthorized");
 const page=await ctx.db.query("credits").withIndex("by_account",q=>q.eq("accountId",account._id)).order("desc").paginate(a.paginationOpts);
 return {...page,page:page.page.map(row=>({id:row._id,amount:row.amount,remaining:row.remaining,reason:creditDescription(row.reason),createdAt:row.createdAt,expiresAt:row.expiresAt,status:row.status}))};
}});
export const statement=query({args:{token:v.string(),creditId:v.id("credits")},handler:async(ctx,a)=>{
 const row=await ctx.db.get(a.creditId);if(!row)throw Error("Credit receipt not found.");
 const account=await ctx.db.get(row.accountId);if(!account)throw Error("Credit account not found.");
 const viewer=await accountForToken(ctx,a.token);
 if(viewer){if(viewer._id!==row.accountId)throw Error("Unauthorized");}
 else if(!await creditAdminRead(ctx,a.token))throw Error("Unauthorized");
 return {number:"DBC-C-"+String(row._id).slice(-10).toUpperCase(),name:account.name??account.email,email:account.email,amount:row.amount,currency:row.currency,issuedAt:row.createdAt,expiresAt:row.expiresAt,reason:creditDescription(row.reason),bookingId:row.bookingId??null};
}});
