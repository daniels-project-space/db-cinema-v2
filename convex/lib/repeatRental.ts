import { exactKitKey } from "../../shared/membership";
import { reviewSettlementFingerprint } from "./reviewEligibility";
import { belongsToRentalAccount } from "./rentalAccount";
import { hasCashDepositPolicy } from "../../shared/rentalSecurity";
import { cashDepositSettlementConfirmed } from "../../shared/depositRefundStatus";
export function safeRepeatRental(b:any,account:any,kit:{listingId:string;qty:number}[]) {
 return belongsToRentalAccount(b,account) && b?.status==="returned" && !!b.actualReturnedAt &&
   (!(b.depositAmount>0)||b.depositRefunded===true&&(!hasCashDepositPolicy(b.securityPolicyVersion)||cashDepositSettlementConfirmed(b))) &&
   (!(b.lateFeeAmount>0)||["paid","waived","none"].includes(b.lateFeeStatus)) && exactKitKey(b.lineItems)===exactKitKey(kit);
}
export function repeatRentalFingerprint(b:any){return JSON.stringify([reviewSettlementFingerprint(b),exactKitKey(b.lineItems)]);}
