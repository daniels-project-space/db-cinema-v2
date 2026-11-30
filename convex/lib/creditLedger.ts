/** Refunded membership credit already promised to an open rental stays usable by that
 * checkout only. It becomes a future-credit offset if spent, never a new card charge. */
export function creditRemainingPence(c:any){
 const value=c?.remaining,remaining=Math.round(value*100),frozen=c?.revokedPendingPence??0;
 if(typeof value!=="number"||!Number.isFinite(value)||!Number.isSafeInteger(remaining)||remaining<0||Math.abs(value*100-remaining)>1e-7||!Number.isSafeInteger(frozen)||frozen<0||frozen>remaining)throw Error("Account-credit balance needs reconciliation.");
 return remaining;
}
export function creditDebit(c:any,amount:number){
 const remaining=creditRemainingPence(c),take=Math.round(amount*100),frozen=c.revokedPendingPence??0;
 if(typeof amount!=="number"||!Number.isFinite(amount)||!Number.isSafeInteger(take)||take<0||take>remaining||Math.abs(amount*100-take)>1e-7)throw Error("Account-credit debit needs reconciliation.");
 const debtPence=Math.max(0,take-Math.max(0,remaining-frozen));
 return {debtPence,patch:{remaining:(remaining-take)/100,status:remaining===take?"spent" as const:"active" as const,revokedPendingPence:Math.max(0,frozen-debtPence)}};
}
export function usableCredit(c:any){return (creditRemainingPence(c)-(c.revokedPendingPence??0))/100;}
export function membershipCreditDebt(account:any,change=0){
 const debt=account?.membershipCreditDebtPence??0,next=debt+change;
 if(!Number.isSafeInteger(debt)||debt<0||!Number.isSafeInteger(change)||!Number.isSafeInteger(next)||next<0)throw Error("Membership credit debt needs reconciliation.");
 return next;
}
