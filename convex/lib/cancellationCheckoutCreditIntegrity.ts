import { checkoutCreditSpentPence, checkoutMembershipCreditSpentPence, creditKind, isGbpCredit } from "./checkoutCredit";

export async function assertCancellationCheckoutCreditIntegrity(ctx:any, booking:any, accountId:any) {
  const spent=checkoutCreditSpentPence(booking);
  if(!spent)return;
  const membership=checkoutMembershipCreditSpentPence(booking);
  const declared=booking.membershipCreditApplied??0;
  if(!Number.isFinite(declared)||Math.round(declared*100)!==membership)throw Error("Checkout membership credit needs reconciliation before cancellation.");
  if(membership>0){
    const grant=booking.membershipCreditGrantId?await ctx.db.get(booking.membershipCreditGrantId):null;
    if(!grant||grant.accountId!==accountId||grant.initialCreditAppliedPence!==membership)throw Error("Checkout membership credit grant needs reconciliation before cancellation.");
  }
  if(booking.creditAllocations===undefined){
    if(spent>membership)throw Error("Checkout credit sources are missing. Review the historical allocation before cancellation.");
    return;
  }
  if(!Array.isArray(booking.creditAllocations)||booking.creditAllocations.length>500)throw Error("Checkout credit allocation needs reconciliation before cancellation.");
  let total=0;const seen=new Set<string>();
  for(const allocation of booking.creditAllocations){
    const amount=Math.round(allocation.amount*100),id=String(allocation.creditId??"");
    if(!id||seen.has(id)||!Number.isFinite(allocation.amount)||!Number.isSafeInteger(amount)||amount<=0||Math.abs(allocation.amount*100-amount)>1e-7)throw Error("Checkout credit allocation needs reconciliation before cancellation.");
    seen.add(id);total+=amount;
    const source=await ctx.db.get(allocation.creditId);
    if(!source||!isGbpCredit(source)||source.accountId!==accountId||creditKind(source)!==allocation.kind)throw Error("Checkout credit source needs reconciliation before cancellation.");
    if(source.membershipGrantId||source.membershipInvoiceId){
      const grant=source.membershipGrantId?await ctx.db.get(source.membershipGrantId):null;
      if(!grant||grant.accountId!==accountId||grant.invoiceId!==source.membershipInvoiceId)throw Error("Checkout credit grant needs reconciliation before cancellation.");
    }
  }
  if(!Number.isSafeInteger(total)||total!==spent-membership)throw Error("Checkout credit allocation needs reconciliation before cancellation.");
}
