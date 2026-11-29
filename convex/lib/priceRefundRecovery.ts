export function requirePriceRefundRecovery(request: any) {
 const receipt=request?.refundReceipt;
 if(!request?.acceptedAt||typeof request.sessionId!=="string"||!request.sessionId.trim()||typeof request.paymentIntentId!=="string"||!request.paymentIntentId.trim()||receipt?.paymentIntentId!==request.paymentIntentId||!Number.isSafeInteger(receipt?.amountPence)||receipt.amountPence<=0||receipt.amountPence!==Math.round(request.delta*100)||!["unknown","pending","failed","awaiting_approval"].includes(receipt.status))throw Error("The original price refund receipt needs review before retrying.");
}
