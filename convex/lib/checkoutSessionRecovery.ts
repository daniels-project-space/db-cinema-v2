/** Stripe setup-only Checkout creates a SetupIntent and carries no charge. */
export function isZeroDueCheckoutSetup(session: any): boolean {
  return session?.mode === "setup" && session.payment_status === "no_payment_required" &&
    (session.amount_total === null || session.amount_total === 0) && !session.payment_intent;
}

/** State guard for retrying a previously accepted Stripe Checkout Session. */
export function checkoutSessionState(session:any):"paid"|"open_unpaid"|"expired_unpaid"|"indeterminate"{
  if(session?.status==="complete"&&(session?.payment_status==="paid"||session?.payment_status==="no_payment_required"))return "paid";
  const unpaid = session?.payment_status === "unpaid" || isZeroDueCheckoutSetup(session);
  if(session?.status==="open"&&unpaid)return "open_unpaid";
  if(session?.status==="expired"&&unpaid)return "expired_unpaid";
  return "indeterminate";
}

/** Expire only a provider-confirmed unpaid session. If it completed while the
 * expiry request was in flight, return that payment for normal reconciliation
 * and keep the original accepted rental untouched. */
export async function expireUnpaidCheckoutSession(args:{
  session:any;
  expireStripe:(sessionId:string)=>Promise<any>;
  retrieveStripe:(sessionId:string)=>Promise<any>;
  canReleaseBooking?:(session:any)=>Promise<boolean>;
  expireBooking:(sessionId:string,sessionStatus:"expired",paymentStatus:"unpaid")=>Promise<boolean>;
}){
  let current=args.session;
  const sessionId=typeof current?.id==="string"&&current.id.length>0?current.id:null;
  if(!sessionId)throw Error("Checkout session identity is missing.");
  if(checkoutSessionState(current)==="open_unpaid"){
    try{current=await args.expireStripe(current.id);}
    catch{current=await args.retrieveStripe(current.id);}
  }
  if(current?.id!==sessionId)throw Error("Checkout session identity changed during reconciliation.");
  const state=checkoutSessionState(current);
  if(state==="paid")return {state:"paid" as const,session:current,bookingExpired:false};
  if(state!=="expired_unpaid")return {state:"indeterminate" as const,session:current,bookingExpired:false};
  if(args.canReleaseBooking && !await args.canReleaseBooking(current))
    return {state:"indeterminate" as const,session:current,bookingExpired:false};
  const bookingExpired=await args.expireBooking(current.id,"expired","unpaid");
  return {state:"expired_unpaid" as const,session:current,bookingExpired};
}
