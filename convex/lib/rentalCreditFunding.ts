import { availableCreditRows, creditKind, creditReservationsFit, isGbpCredit, reconcileReleasedCredit } from "./checkoutCredit";
import { creditDebit, membershipCreditDebt } from "./creditLedger";
import { assertRentalCreditReservationIntegrity } from "./rentalCreditReservationIntegrity";
import { rentalOwnedByAccount } from "./rentalAccount";
import { queueRmv2Sync } from "./rmv2SyncQueue";

export type RentalCreditOperation = "addition" | "extension" | "delivery" | "swap";

export class RentalCreditUnavailable extends Error {}
const operationTables:Record<RentalCreditOperation,string>={addition:"rental_additions",extension:"booking_change_requests",delivery:"rental_delivery_quotes",swap:"rental_item_swaps"};

async function creditOperation(ctx:any,operationType:RentalCreditOperation,operationId:string){
  const table=operationTables[operationType];
  const id=table&&typeof operationId==="string"?ctx.db.normalizeId(table,operationId):null;
  return id?await ctx.db.get(id):null;
}

function eligibleRentalCreditPence(operationType:RentalCreditOperation,operation:any):number {
  const pounds=operationType==="addition"?operation?.lineTotal:operationType==="extension"?operation?.priceDelta:undefined;
  const pence=operationType==="delivery"?operation?.amountPence:operationType==="swap"?operation?.quote?.deltaPence:typeof pounds==="number"?Math.round(pounds*100):undefined;
  if(!Number.isSafeInteger(pence)||pence<=0||typeof pounds==="number"&&(!Number.isFinite(pounds)||Math.abs(pounds*100-pence)>1e-7))
    throw new RentalCreditUnavailable("The eligible rental charge needs review before using account credit.");
  return pence;
}

async function assertNoMissingRentalCredit(ctx:any,operationType:RentalCreditOperation,operationId:string){
  const operation=await creditOperation(ctx,operationType,operationId);
  if(!operation||(operationType==="extension"&&operation.type!=="extend"))throw new RentalCreditUnavailable("The rental operation is missing. Review its account-credit allocation.");
  const optedIn=operationType==="extension"?operation.useAccountCredit:operation.creditOptIn;
  if(optedIn||operation.creditReservationId||(operation.creditAppliedPence??0)!==0)
    throw new RentalCreditUnavailable("The rental account-credit reservation is missing. Review its payment allocation.");
}

export async function reservationForOperation(ctx:any,operationType:RentalCreditOperation,operationId:string){
  return await ctx.db.query("rental_credit_reservations").withIndex("by_operation",(q:any)=>q.eq("operationType",operationType).eq("operationId",operationId)).unique();
}

export async function assertRentalCreditReservationOwner(ctx:any,reservation:any){
  const operation=await creditOperation(ctx,reservation?.operationType,reservation?.operationId);
  const accountId=reservation?.operationType==="addition"?operation?.customerAccountId:operation?.accountId;
  const optedIn=reservation?.operationType==="extension"?operation?.useAccountCredit:operation?.creditOptIn;
  if(!operation||reservation.operationType==="extension"&&operation.type!=="extend"||!optedIn||operation.creditReservationId!==reservation._id||operation.bookingId!==reservation.bookingId||accountId!==reservation.accountId||operation.creditAppliedPence!==reservation.amountPence)
    throw Error("The rental account-credit reservation no longer matches its operation. Review the payment allocation.");
}

export async function assertRentalCreditAllocationSources(ctx:any,reservation:any){
  for(const allocation of reservation.allocations){
    const source=await ctx.db.get(allocation.creditId);
    if(!source||!isGbpCredit(source)||source.accountId!==reservation.accountId||creditKind(source)!==allocation.kind||String(source.membershipGrantId??"")!==String(allocation.membershipGrantId??"")||String(source.membershipInvoiceId??"")!==String(allocation.membershipInvoiceId??""))throw Error("An original account-credit source is missing or no longer matches its rental allocation.");
    if(allocation.membershipGrantId||allocation.membershipInvoiceId){
      const grant=allocation.membershipGrantId?await ctx.db.get(allocation.membershipGrantId):null;
      if(!grant||grant.accountId!==reservation.accountId||!allocation.membershipInvoiceId||grant.invoiceId!==allocation.membershipInvoiceId)throw Error("The membership credit grant needs reconciliation before credit can be restored.");
    }
  }
}

export async function availableRentalCreditPence(ctx:any,accountId:any){
  const rows=await availableCreditRows(ctx,accountId);
  return rows.reduce((sum:number,row:any)=>sum+Math.max(0,row.availablePence),0);
}

export async function reserveRentalCredit(ctx:any,args:{accountId:any;bookingId:any;operationType:RentalCreditOperation;operationId:string;requestedPence:number;expiresAt?:number;deferBookingSync?:boolean}){
  if(!Number.isSafeInteger(args.requestedPence)||args.requestedPence<0)throw Error("Invalid account-credit amount.");
  const operation=await creditOperation(ctx,args.operationType,args.operationId);
  if(!operation||(args.operationType==="extension"&&operation.type!=="extend"))
    throw new RentalCreditUnavailable("The rental operation is missing. Review its account-credit allocation.");
  const operationAccount=args.operationType==="addition"?operation.customerAccountId:operation.accountId;
  const account=await ctx.db.get(args.accountId),booking=await ctx.db.get(args.bookingId);
  if(operation.bookingId!==args.bookingId||operationAccount&&operationAccount!==args.accountId||!account||!await rentalOwnedByAccount(ctx,booking,account))
    throw new RentalCreditUnavailable("The account-credit request does not belong to this rental operation.");
  const prior=await reservationForOperation(ctx,args.operationType,args.operationId);
  if(prior){
    if(prior.accountId!==args.accountId||prior.bookingId!==args.bookingId)throw Error("Account-credit reservation belongs to another rental.");
    assertRentalCreditReservationIntegrity(prior);
    const optedIn=args.operationType==="extension"?operation.useAccountCredit:operation.creditOptIn;
    if(prior.bindingProtocol!==undefined&&prior.bindingProtocol!==1)throw new RentalCreditUnavailable("The account-credit reservation version needs reconciliation.");
    if(prior.bindingProtocol===1||optedIn||operation.creditReservationId||(operation.creditAppliedPence??0)!==0)await assertRentalCreditReservationOwner(ctx,prior);
    if(prior.requestedPence!==undefined&&prior.requestedPence!==args.requestedPence)throw Error("The account-credit request changed. Review the updated payment before continuing.");
    if(prior.state!=="reserved"&&prior.state!=="consumed")throw Error("This account-credit choice is already closed. Request a fresh quote.");
    if(args.requestedPence>eligibleRentalCreditPence(args.operationType,operation))throw new RentalCreditUnavailable("Account credit cannot exceed the eligible rental charge.");
    return prior;
  }
  if(operation.creditReservationId||(operation.creditAppliedPence??0)!==0)
    throw new RentalCreditUnavailable("The rental account-credit reservation is missing. Review its payment allocation.");
  if(args.requestedPence===0)return null;
  if(account.blockedAt!=null||booking.cancellationDecision||booking.returnDecision||!["pending_payment","confirmed","active"].includes(booking.status))
    throw new RentalCreditUnavailable("This rental cannot start a new account-credit payment.");
  if(args.requestedPence>eligibleRentalCreditPence(args.operationType,operation))throw new RentalCreditUnavailable("Account credit cannot exceed the eligible rental charge.");
  const rows=await availableCreditRows(ctx,args.accountId),allocations:any[]=[];
  let need=args.requestedPence;
  for(const row of rows){
    const amountPence=Math.min(need,Math.max(0,row.availablePence));
    if(amountPence>0){allocations.push({creditId:row._id,amountPence,kind:row.kind,...(row.membershipGrantId?{membershipGrantId:row.membershipGrantId}:{}),...(row.membershipInvoiceId?{membershipInvoiceId:row.membershipInvoiceId}:{})});need-=amountPence;}
    if(need===0)break;
  }
  const amountPence=args.requestedPence-need;
  if(amountPence<=0)throw Error("No account credit is currently available. Review the payment total again.");
  const now=Date.now(),id=await ctx.db.insert("rental_credit_reservations",{
    accountId:args.accountId,bookingId:args.bookingId,operationType:args.operationType,operationId:args.operationId,
    state:"reserved",bindingProtocol:1,requestedPence:args.requestedPence,amountPence,allocations,createdAt:now,updatedAt:now,...(args.expiresAt?{expiresAt:args.expiresAt}:{}),
  });
  if (!args.deferBookingSync) await queueRmv2Sync(ctx,args.bookingId,false);
  return await ctx.db.get(id);
}

export async function consumeRentalCredit(ctx:any,operationType:RentalCreditOperation,operationId:string,options?:{deferBookingSync:boolean}){
  const reservation=await reservationForOperation(ctx,operationType,operationId);
  if(!reservation){await assertNoMissingRentalCredit(ctx,operationType,operationId);return {amountPence:0,allocations:[],already:true};}
  try { assertRentalCreditReservationIntegrity(reservation); }
  catch (error) { throw new RentalCreditUnavailable(error instanceof Error ? error.message : "Account-credit reservation needs reconciliation."); }
  try { await assertRentalCreditReservationOwner(ctx,reservation); }
  catch (error) { throw new RentalCreditUnavailable(error instanceof Error ? error.message : "Account-credit reservation needs reconciliation."); }
  const account=await ctx.db.get(reservation.accountId);
  if(!account)throw new RentalCreditUnavailable("The account holding this credit no longer exists.");
  const booking=await ctx.db.get(reservation.bookingId);
  if(!await rentalOwnedByAccount(ctx,booking,account))throw new RentalCreditUnavailable("The rental no longer belongs to the account holding this credit. Review the payment allocation.");
  if(reservation.state==="consumed"){
    if((reservation.restoredPence??0)>0)throw new RentalCreditUnavailable("This account credit has already been partly restored. Review the payment allocation.");
    return {amountPence:reservation.amountPence,allocations:reservation.allocations,already:true};
  }
  if(reservation.state!=="reserved")throw new RentalCreditUnavailable("The account-credit reservation is no longer available.");
  const activeOperation={addition:booking?.activeAdditionId,extension:booking?.activeExtensionId,delivery:booking?.activeDeliveryQuoteId,swap:booking?.activeItemSwapId}[operationType];
  if(!activeOperation||String(activeOperation)!==operationId||booking.activeExchangeProposalId||booking.cancellationDecision||booking.returnDecision||!["pending_payment","confirmed","active"].includes(booking.status))
    throw new RentalCreditUnavailable("The rental operation is no longer active. Review the account-credit allocation.");
  const operation=await creditOperation(ctx,operationType,operationId);
  const eligible=eligibleRentalCreditPence(operationType,operation);
  if(reservation.amountPence>eligible)
    throw new RentalCreditUnavailable("The account-credit reservation exceeds the eligible rental charge. Review the payment allocation.");
  let debtPence=0;
  const debits:{id:any;patch:any}[]=[];
  for(const allocation of reservation.allocations){
    const credit=await ctx.db.get(allocation.creditId),amount=allocation.amountPence;
    if(!credit||credit.status!=="active"||!isGbpCredit(credit)||credit.accountId!==reservation.accountId||creditKind(credit)!==allocation.kind||String(credit.membershipGrantId??"")!==String(allocation.membershipGrantId??"")||String(credit.membershipInvoiceId??"")!==String(allocation.membershipInvoiceId??"")||!Number.isSafeInteger(reservation.createdAt)||reservation.createdAt<=0||reservation.createdAt>Date.now()||!Number.isSafeInteger(credit.createdAt)||!Number.isSafeInteger(credit.expiresAt)||credit.createdAt>reservation.createdAt||credit.expiresAt<=reservation.createdAt||!Number.isSafeInteger(amount)||amount<=0||!Number.isFinite(credit.remaining)||Math.round(credit.remaining*100)<amount)
      throw new RentalCreditUnavailable("Your available credit changed. Review the updated payment before continuing.");
    let debit:ReturnType<typeof creditDebit>;
    try { debit=creditDebit(credit,amount/100); }
    catch (error) { throw new RentalCreditUnavailable(error instanceof Error ? error.message : "Your available credit needs reconciliation."); }
    debits.push({id:credit._id,patch:debit.patch});
    debtPence+=debit.debtPence;
  }
  if(!await creditReservationsFit(ctx,account,reservation.allocations.map((allocation:any)=>String(allocation.creditId))))
    throw new RentalCreditUnavailable("Account-credit reservations need reconciliation before this rental operation can be settled.");
  const nextDebt=membershipCreditDebt(account,debtPence);
  for(const debit of debits)await ctx.db.patch(debit.id,debit.patch);
  if(debtPence)await ctx.db.patch(account._id,{membershipCreditDebtPence:nextDebt});
  await ctx.db.patch(reservation._id,{state:"consumed",consumedAt:Date.now(),updatedAt:Date.now()});
  if(!options?.deferBookingSync)await queueRmv2Sync(ctx,reservation.bookingId,false);
  return {amountPence:reservation.amountPence,allocations:reservation.allocations,already:false};
}

export async function releaseRentalCredit(ctx:any,operationType:RentalCreditOperation,operationId:string,options?:{deferBookingSync:boolean}){
  const reservation=await reservationForOperation(ctx,operationType,operationId);
  if(!reservation){await assertNoMissingRentalCredit(ctx,operationType,operationId);return false;}
  assertRentalCreditReservationIntegrity(reservation);
  await assertRentalCreditReservationOwner(ctx,reservation);
  if(reservation.state==="released"||reservation.state==="restored")return false;
  if(reservation.state==="consumed")throw Error("Consumed account credit must be restored with its refund.");
  const account=await ctx.db.get(reservation.accountId),booking=await ctx.db.get(reservation.bookingId);
  if(!account||!await rentalOwnedByAccount(ctx,booking,account))throw Error("The rental no longer belongs to the account holding this credit. Review the payment allocation.");
  await assertRentalCreditAllocationSources(ctx,reservation);
  await ctx.db.patch(reservation._id,{state:"released",releasedAt:Date.now(),updatedAt:Date.now()});
  await reconcileReleasedCredit(ctx,{accountId:reservation.accountId,creditAllocations:reservation.allocations.map((allocation:any)=>({creditId:allocation.creditId,amount:allocation.amountPence/100}))});
  if(!options?.deferBookingSync)await queueRmv2Sync(ctx,reservation.bookingId,false);
  return true;
}

export async function restoreRentalCredit(ctx:any,operationType:RentalCreditOperation,operationId:string,requestedPence?:number,summaryRequestId?:string){
  const reservation=await reservationForOperation(ctx,operationType,operationId);
  if(!reservation){
    await assertNoMissingRentalCredit(ctx,operationType,operationId);
    if(requestedPence!==undefined&&requestedPence!==0)throw new RentalCreditUnavailable("The rental has no account-credit reservation to restore.");
    return {amountPence:0,already:true};
  }
  assertRentalCreditReservationIntegrity(reservation);
  await assertRentalCreditReservationOwner(ctx,reservation);
  const totalPence=reservation.amountPence,restoredPence=reservation.restoredPence??0;
  const targetPence=requestedPence??totalPence;
  if(!Number.isSafeInteger(targetPence)||targetPence<0||targetPence>totalPence)throw Error("The account-credit restoration amount is invalid.");
  if(reservation.state==="restored")return {amountPence:0,already:true};
  if(reservation.state!=="consumed")throw Error("Only consumed account credit can be restored.");
  if(targetPence<=restoredPence)return {amountPence:0,issuedPence:0,creditIds:[],already:true};
  await assertRentalCreditAllocationSources(ctx,reservation);
  const now=Date.now(),expiry=now+365*86400000,remainingPence=targetPence-restoredPence;
  const alreadyBySource=new Map<string,number>((reservation.restoredAllocations??[]).map((row:any)=>[String(row.creditId),row.amountPence]));
  const restoredAllocations:any[]=[];let amountLeft=remainingPence,issuedPence=0;const creditIds:string[]=[];
  for(let index=0;index<reservation.allocations.length&&amountLeft>0;index++){
    const allocation=reservation.allocations[index],creditIdKey=String(allocation.creditId);
    const priorRestored=alreadyBySource.get(creditIdKey)??0,availablePence=allocation.amountPence-priorRestored;
    const takePence=Math.min(amountLeft,Math.max(0,availablePence));
    if(takePence<=0)continue;
    const requestId=`rental-credit-restore-${operationType}-${operationId}-${targetPence}-${index}`;
    const prior=await ctx.db.query("credit_issues").withIndex("by_request",(q:any)=>q.eq("requestId",requestId)).unique();
    const account=await ctx.db.get(reservation.accountId),grant=allocation.membershipGrantId?await ctx.db.get(allocation.membershipGrantId):null;
    if(!account)throw Error("The account holding this credit no longer exists.");
    const debt=membershipCreditDebt(account),offset=grant?.revokedPence?Math.min(takePence,debt):0;
    if(offset)await ctx.db.patch(account._id,{membershipCreditDebtPence:membershipCreditDebt(account,-offset)});
    const amountToIssue=takePence-offset;
    if(prior){
      if(prior.accountId!==reservation.accountId||prior.bookingId!==reservation.bookingId||prior.amountPence!==amountToIssue)throw Error("Restored account credit does not match its original allocation.");
      if(prior.creditId)creditIds.push(String(prior.creditId));
      issuedPence+=prior.amountPence;
    }else if(amountToIssue>0){
      const amount=amountToIssue/100;
      const creditId=await ctx.db.insert("credits",{accountId:reservation.accountId,kind:allocation.kind,currency:"GBP",amount,remaining:amount,reason:`rental_operation_restored:${operationType}:${operationId}`,bookingId:reservation.bookingId,createdAt:now,expiresAt:expiry,status:"active",...(allocation.membershipGrantId?{membershipGrantId:allocation.membershipGrantId}:{}),...(allocation.membershipInvoiceId?{membershipInvoiceId:allocation.membershipInvoiceId}:{})});
      await ctx.db.insert("credit_issues",{requestId,bookingId:reservation.bookingId,accountId:reservation.accountId,creditId,...(summaryRequestId?{summaryRequestId}:{}),amountPence:amountToIssue,reason:`Restored ${operationType} account credit`,createdAt:now,expiresAt:expiry});
      creditIds.push(String(creditId));issuedPence+=amountToIssue;
    }
    alreadyBySource.set(creditIdKey,priorRestored+takePence);amountLeft-=takePence;
  }
  if(amountLeft>0)throw Error("The account-credit restoration exceeds its original source allocation.");
  for(const allocation of reservation.allocations){const amountPence=alreadyBySource.get(String(allocation.creditId))??0;if(amountPence>0)restoredAllocations.push({creditId:allocation.creditId,amountPence});}
  const complete=targetPence===totalPence;
  await ctx.db.patch(reservation._id,{state:complete?"restored":"consumed",restoredPence:targetPence,restoredAllocations,...(complete?{restoredAt:now}:{}),updatedAt:now});
  await queueRmv2Sync(ctx,reservation.bookingId,false);
  return {amountPence:remainingPence,issuedPence,creditIds,expiresAt:expiry,already:false};
}
