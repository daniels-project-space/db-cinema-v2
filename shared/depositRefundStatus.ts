import {stripeApprovalLink} from "./stripeApprovalLink";
export type DepositRefundState="not_started"|"processing"|"awaiting_approval"|"pending"|"succeeded"|"failed";
type StoredRefundReceipt={
 stripeRefundId?:string;
 amountPence:number;
 status:string;
 approvalUrl?:string;
 approvalRequestId?:string;
 attemptKey?:string;
};
function confirmedReceiptTotal(receipts:any[],expectedPence:number):number|null{
 const sources=new Set<string>(),refunds=new Set<string>();let total=0;
 for(const receipt of receipts){
  if(receipt?.status!=="succeeded")continue;
  if(typeof receipt.paymentIntentId!=="string"||!receipt.paymentIntentId||typeof receipt.stripeRefundId!=="string"||!receipt.stripeRefundId||sources.has(receipt.paymentIntentId)||refunds.has(receipt.stripeRefundId)||!Number.isSafeInteger(receipt.amountPence)||receipt.amountPence<=0)return null;
  sources.add(receipt.paymentIntentId);refunds.add(receipt.stripeRefundId);total+=receipt.amountPence;
  if(!Number.isSafeInteger(total)||total>expectedPence)return null;
 }
 return total;
}
/** A recorded refund request is not evidence that the bank has accepted it. */
export function cashDepositSettlementConfirmed(b:any):boolean{
 if(!b?.depositRefunded)return false;
 const deposit=b.depositAmount,kept=b.depositKept??0,refunded=b.depositRefundAmount;
 if(!Number.isFinite(deposit)||!Number.isFinite(kept)||!Number.isFinite(refunded)||deposit<0||kept<0||refunded<0)return false;
 const depositPence=Math.round(deposit*100),keptPence=Math.round(kept*100),refundPence=Math.round(refunded*100);
 if(!Number.isSafeInteger(depositPence)||!Number.isSafeInteger(keptPence)||!Number.isSafeInteger(refundPence)||depositPence/100!==deposit||keptPence/100!==kept||refundPence/100!==refunded||depositPence-keptPence!==refundPence)return false;
 if(refundPence===0)return true;
 if(!Array.isArray(b.depositReturnReceipts)||!b.depositReturnReceipts.length)return false;
 return b.depositReturnReceipts.every((receipt:any)=>receipt?.status==="succeeded")&&confirmedReceiptTotal(b.depositReturnReceipts,refundPence)===refundPence;
}
/** Issuing a refund and the bank settling it are different states. */
export function depositRefundState(receipts:any[],expectedPence:number):DepositRefundState{
 if(!Number.isSafeInteger(expectedPence)||expectedPence<0)throw Error("Invalid deposit refund amount.");
 if(expectedPence===0)return "succeeded";
 if(!receipts.length)return "not_started";
 if(receipts.some(r=>r.status==="failed"))return "failed";
 if(receipts.some(r=>r.status==="awaiting_approval"))return "awaiting_approval";
 if(confirmedReceiptTotal(receipts,expectedPence)===null||receipts.some(r=>!Number.isSafeInteger(r.amountPence)||r.amountPence<=0)||receipts.reduce((n,r)=>n+r.amountPence,0)!==expectedPence||receipts.some(r=>r.status==="unknown"))return "processing";
 return receipts.every(r=>r.status==="succeeded")?"succeeded":"pending";
}
export function depositRefundProjection(b:any){
 const expectedPence=b.returnDecision?.legacyRefundPence??Math.round(Math.max(0,(b.depositAmount??0)-(b.returnDecision?.depositKept??b.depositKept??0))*100);
 const rows:StoredRefundReceipt[]=b.depositReturnReceipts??[];
 return {state:depositRefundState(rows,expectedPence),amount:expectedPence/100,receipts:rows.map(r=>({refundId:r.stripeRefundId??null,amount:r.amountPence/100,status:r.status,approvalUrl:r.status==="awaiting_approval"?stripeApprovalLink(r.approvalUrl,r.approvalRequestId)??null:null,attemptKey:r.attemptKey??null}))};
}
export function capturedHoldRefundProjection(b:any) {
 const allocations=b.returnDecision?.capturedHoldRefunds??[];
 const expectedPence=allocations.reduce((sum:number,row:{amountPence:number})=>sum+row.amountPence,0);
 const rows:StoredRefundReceipt[]=b.depositHoldReturnReceipts??[];
 return {state:depositRefundState(rows,expectedPence),amount:expectedPence/100,
  receipts:rows.map(r=>({
   refundId:r.stripeRefundId??null,amount:r.amountPence/100,status:r.status,
   approvalUrl:r.status==="awaiting_approval"?stripeApprovalLink(r.approvalUrl,r.approvalRequestId)??null:null,
  }))};
}
export function depositRefundStatementFields(b:any){
 const expected=b.returnDecision?.legacyRefundPence??Math.round(Math.max(0,(b.depositAmount??0)-(b.returnDecision?.depositKept??b.depositKept??0))*100),rows=b.depositReturnReceipts??[];
 return {depositRefundState:depositRefundState(rows,expected),securityRefundedConfirmed:(confirmedReceiptTotal(rows,expected)??0)/100};
}
