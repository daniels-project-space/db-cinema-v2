export async function recoverPaidCheckoutReadOnly(client:any, args:{sessionId?:string; createdAt:number; metadataKey:string; operationId:string; amountPence:number; allowNoPayment?:boolean}){
  if(!Number.isSafeInteger(args.createdAt)||args.createdAt<=0||!Number.isSafeInteger(args.amountPence)||args.amountPence<0)throw Error("Payment recovery needs review.");
  const matches:any[]=[];
  const consider=(session:any)=>{
    if(session.metadata?.[args.metadataKey]!==args.operationId)return;
    if(session.currency!=="gbp"||session.amount_total!==args.amountPence)throw Error("The original payment receipt needs review.");
    matches.push(session);
  };
  if(args.sessionId){const session=await client.checkout.sessions.retrieve(args.sessionId);if(session.id!==args.sessionId)throw Error("The original payment receipt needs review.");consider(session);}
  else{
    let scanned=0;
    for await(const session of client.checkout.sessions.list({created:{gte:Math.floor(args.createdAt/1000)-5},limit:100})){
      if(++scanned>100)throw Error("Payment history needs review; the original payment remains locked.");
      consider(session);
    }
  }
  if(matches.length!==1)throw Error("The original payment needs review; no new payment link was created.");
  const session=matches[0];
  if(session.status!=="complete"||(session.payment_status!=="paid"&&!(args.allowNoPayment&&session.payment_status==="no_payment_required")))throw Error("Verification is being checked; the original payment remains locked.");
  return session;
}
