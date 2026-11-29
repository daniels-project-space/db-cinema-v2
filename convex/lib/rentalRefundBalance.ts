import { RefundReviewRequired } from "./approvedRefund";

export function addMembershipRefund(refunds:Map<string,number>,id:string,amount:number){
 const total=(refunds.get(id)??0)+amount;
 if(!id||!Number.isSafeInteger(amount)||amount<0||!Number.isSafeInteger(total))throw new RefundReviewRequired("Refund amounts need reconciliation before another refund can be issued.");
 refunds.set(id,total);
}

/** A combined subscription payment contains money outside the rental ledger.
 * Only provider credit notes scoped entirely to membership can identify those
 * refunds. Unknown refunds stay conservative; no allocation can exceed cash. */
export function rentalRefundBalance(received:number,cap:number|undefined,refunds:{id:string;amount:number;status:string|null}[],membershipRefunds:Map<string,number>){
 const valid=(amount:number)=>Number.isSafeInteger(amount)&&amount>=0;
 const review=()=>new RefundReviewRequired("Refund amounts need reconciliation before another refund can be issued.");
 if(!valid(received)||(cap!==undefined&&!valid(cap)))throw review();
 let total=0,rental=0;const seen=new Set<string>();
 for(const r of refunds){
  if(!r.id||seen.has(r.id)||!valid(r.amount))throw review();
  seen.add(r.id);
  const membership=membershipRefunds.get(r.id)??0;
  if(!valid(membership)||membership>r.amount)throw review();
  if(r.status==="failed"||r.status==="canceled")continue;
  total+=r.amount;rental+=r.amount-membership;
  if(!valid(total)||!valid(rental))throw review();
 }
 return Math.max(0,Math.min(Math.min(received,cap??received)-rental,received-total));
}
