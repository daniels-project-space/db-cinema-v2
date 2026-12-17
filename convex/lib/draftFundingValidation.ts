import { assertRentalCreditReservationIntegrity } from "./rentalCreditReservationIntegrity";
import { creditRemainingPence } from "./creditLedger";
import { creditKind, isGbpCredit } from "./checkoutCredit";
import { checkoutCreditSources, checkoutLineAllocation, rentalDiscountPickupDates } from "../../shared/checkoutLineAllocation";
import { validateFrozenCreditProvenanceV1 } from "../../shared/frozenCreditProvenance";

function money(value:unknown):number {
  if(typeof value!=="number" || !Number.isFinite(value) || value<0 || !Number.isSafeInteger(Math.round(value*100)) || Math.abs(value*100-Math.round(value*100))>0.000001)throw Error("Invalid funding amount");
  return Math.round(value*100);
}

export function validateDraftFunding(input:{booking:any;addition:any;reservation:any;credits:any[];membershipGrant:any;receipt:any}, options:{requireReceipt?:boolean}={}) {
  const {booking,addition,reservation,credits,membershipGrant,receipt}=input;
  if(!booking?.accountId || !addition?.draftReplacement || addition.bookingId!==booking._id || !Array.isArray(booking.lineItems) || !Array.isArray(booking.checkoutLineFunding) || booking.lineItems.length!==booking.checkoutLineFunding.length)throw Error("Incomplete booking funding");
  if(booking.checkoutCreditState != null && booking.checkoutCreditState!=="unspent" || booking.paidConfirmedAt != null)throw Error("Checkout credit was already settled or needs reconciliation");
  const originalCredit=money(booking.creditApplied??0),membership=money(booking.membershipCreditApplied??0),accountCredit=originalCredit-membership;
  if(accountCredit<0 || money(booking.total)!==money(addition.baseTotal) || money(booking.depositAmount)!==money(addition.baseSecurity))throw Error("Changed booking funding");
  const allocations=booking.creditAllocations??[],sources=booking.checkoutLineCreditSources??[];
  if(!Array.isArray(allocations)||!Array.isArray(sources))throw Error("Missing credit sources");
  const expected=new Map<string,number>(),actual=new Map<string,number>(),byLine=new Map<number,number>(),creditMap=new Map(credits.map(row=>[String(row._id),row]));
  const verify=(id:any,kind:any,at:number)=>{const credit=creditMap.get(String(id));if(!credit||credit.status!=='active'||!Number.isSafeInteger(credit.revokedPendingPence??0)||(credit.revokedPendingPence??0)!==0||!Number.isFinite(at)||!Number.isFinite(credit.createdAt)||credit.createdAt>at||!Number.isFinite(credit.expiresAt)||credit.expiresAt<=at||String(credit.accountId)!==String(booking.accountId)||!['refund','earned'].includes(kind)||creditKind(credit)!==kind||!isGbpCredit(credit))throw Error("Unverified credit source");if(credit.membershipGrantId&&(!membershipGrant||String(credit.membershipGrantId)!==String(membershipGrant._id)||String(membershipGrant.accountId)!==String(booking.accountId)||!credit.membershipInvoiceId||credit.membershipInvoiceId!==membershipGrant.invoiceId))throw Error("Credit grant needs verification");return credit;};
  const kinds={refund:0,earned:0};
  for(const row of allocations){verify(row.creditId,row.kind,booking._creationTime);const key=String(row.creditId)+':'+row.kind,amount=money(row.amount);if(amount<=0)throw Error("Invalid credit source amount");if(expected.has(key))throw Error("Duplicate credit source");expected.set(key,amount);kinds[row.kind as 'refund'|'earned']+=amount;}
  if(accountCredit && (booking.refundCreditApplied===undefined||booking.earnedCreditApplied===undefined) || money(booking.refundCreditApplied??0)!==kinds.refund || money(booking.earnedCreditApplied??0)!==kinds.earned)throw Error("Credit kinds do not balance");
  for(const row of sources){verify(row.creditId,row.kind,booking._creationTime);if(!Number.isSafeInteger(row.lineIndex)||row.lineIndex < -1||row.lineIndex>=booking.lineItems.length)throw Error("Invalid funding line");const amount=money(row.amount),key=String(row.creditId)+':'+row.kind;if(amount<=0)throw Error("Invalid credit source amount");actual.set(key,(actual.get(key)??0)+amount);byLine.set(row.lineIndex,(byLine.get(row.lineIndex)??0)+amount);}
  if([...expected.values()].reduce((sum,amount)=>sum+amount,0)!==accountCredit || expected.size!==actual.size || [...expected].some(([key,amount])=>actual.get(key)!==amount))throw Error("Credit sources do not balance");
  if((byLine.get(-1)??0)>money(booking.deliveryFee??0)+money(booking.sameDayFee??0))throw Error("Non-item credit exceeds eligible fees");
  const expectedSources=checkoutCreditSources([...booking.checkoutLineFunding.map((row:any)=>({accountCredit:row.accountCredit})),{accountCredit:(byLine.get(-1)??0)/100}],allocations)
    .map(row=>({...row,lineIndex:row.lineIndex===booking.lineItems.length?-1:row.lineIndex}));
  const sourceTotals=(rows:any[])=>{const totals=new Map<string,number>();for(const row of rows){const key=JSON.stringify([row.lineIndex,String(row.creditId),row.kind]),amount=(totals.get(key)??0)+money(row.amount);if(!Number.isSafeInteger(amount))throw Error("Credit source total is too large");totals.set(key,amount);}return JSON.stringify([...totals.entries()].sort(([left],[right])=>left.localeCompare(right)));};
  if(sourceTotals(expectedSources)!==sourceTotals(sources))throw Error("Credit source provenance changed");
  let membershipLines=0,discountLines=0;
  let itemGross=0;
  for(const [index,row] of booking.checkoutLineFunding.entries()){
    const line=booking.lineItems[index];
    if(String(row.listingId)!==String(line.listingId)||row.start!==line.start||row.end!==line.end||row.qty!==line.qty||money(row.gross)!==money(line.lineTotal))throw Error("Funding line changed");
    const gross=money(row.gross),discount=money(row.discount),member=money(row.membershipCredit),account=money(row.accountCredit),card=money(row.card);
    itemGross+=gross;
    if(!Number.isSafeInteger(itemGross))throw Error("Funding total is too large");
    if(discount+member+account+card!==gross || account!==(byLine.get(index)??0))throw Error("Funding line does not balance");
    membershipLines+=member;
    discountLines+=discount;
  }
  if(membershipLines!==membership)throw Error("Membership lines do not balance");
  if(!Number.isSafeInteger(discountLines)||discountLines!==money(booking.discount??0))throw Error("Discount lines do not balance");
  const grossTotal=itemGross+money(booking.deliveryFee??0)+money(booking.sameDayFee??0)+money(booking.depositAmount)-money(booking.discount??0);
  if(!Number.isSafeInteger(grossTotal)||grossTotal<originalCredit||grossTotal-originalCredit!==money(booking.total))throw Error("Booking total does not balance");
  if(membershipGrant&&(!Number.isSafeInteger(membershipGrant.revokedPence??0)||(membershipGrant.revokedPence??0)!==0))throw Error("Membership grant needs verification");
  if(membership && (!membershipGrant || String(membershipGrant._id)!==String(booking.membershipCreditGrantId) || String(membershipGrant.accountId)!==String(booking.accountId) || !membershipGrant.invoiceId || !Number.isSafeInteger(membershipGrant.initialCreditAppliedPence) || membershipGrant.initialCreditAppliedPence<membership))throw Error("Membership grant needs verification");
  let additionCredit=0;
  const combinedReserved=new Map<string,number>();
  for(const row of allocations)combinedReserved.set(String(row.creditId),(combinedReserved.get(String(row.creditId))??0)+money(row.amount));
  if(addition.creditOptIn && (addition.creditAppliedPence??0)>0){
    assertRentalCreditReservationIntegrity(reservation);
    if(reservation._id!==addition.creditReservationId || reservation.operationType!=='addition' || reservation.operationId!==String(addition._id) || reservation.bookingId!==booking._id || reservation.accountId!==booking.accountId || addition.customerAccountId!==booking.accountId || reservation.state!=='reserved' || reservation.amountPence!==addition.creditAppliedPence)throw Error("Addition reservation changed");
    for(const row of reservation.allocations){const credit=verify(row.creditId,row.kind,reservation.createdAt);if(String(credit.membershipGrantId??'')!==String(row.membershipGrantId??'')||String(credit.membershipInvoiceId??'')!==String(row.membershipInvoiceId??''))throw Error("Addition credit source changed");combinedReserved.set(String(row.creditId),(combinedReserved.get(String(row.creditId))??0)+row.amountPence);}
    additionCredit=reservation.amountPence;
  }else if(reservation || addition.creditReservationId || (addition.creditAppliedPence??0)!==0)throw Error("Unexpected addition credit");
  for(const [id,amount] of combinedReserved)if(!Number.isSafeInteger(amount)||creditRemainingPence(creditMap.get(id))<amount)throw Error("Combined credit reservations exceed the source balance");
  const line=money(addition.lineTotal),security=money(addition.securityCharge),fee=money(addition.membershipFee??0);
  if(additionCredit>line)throw Error("Addition credit requires wider allocation");
  const due=money(booking.total)+line+security+fee-additionCredit;
  if(!Number.isSafeInteger(due)||due<0)throw Error("Replacement due does not balance");
  if(options.requireReceipt!==false){
    const savedReceipt=addition.draftPaymentReceipt;
    if(!addition.sessionId||booking.stripeCheckoutSessionId!==addition.sessionId||addition.cardDuePence!==due||receipt?.sessionId!==addition.sessionId||receipt.amountTotalPence!==due||receipt.currency?.toLowerCase()!=='gbp'||!savedReceipt||savedReceipt.sessionId!==receipt.sessionId||savedReceipt.amountTotalPence!==due||savedReceipt.paymentStatus!==receipt.paymentStatus||savedReceipt.paymentIntentId!==receipt.paymentIntentId||(due===0?receipt.paymentStatus!=='no_payment_required'||!!receipt.paymentIntentId||!!addition.paymentIntentId:receipt.paymentStatus!=='paid'||!receipt.paymentIntentId||addition.paymentIntentId!==receipt.paymentIntentId||addition.cardPaidPence!==due))throw Error("Replacement receipt does not balance");
  }
  return {duePence:due,nonItemCreditPence:byLine.get(-1)??0,additionCreditPence:additionCredit,additionCardPence:line-additionCredit};
}

export function buildDraftFundingPlan(input:{booking:any;addition:any;reservation:any;credits:any[];membershipGrant:any;receipt:any}, options:{requireReceipt?:boolean}={}) {
  const requireReceipt=options.requireReceipt!==false;
  const balance=validateDraftFunding(input,{requireReceipt});
  const {booking,addition,reservation,receipt}=input;
  const addedFunding={listingId:addition.listingId,start:addition.start,end:addition.end,qty:addition.qty,gross:addition.lineTotal,discount:0,membershipCredit:0,accountCredit:balance.additionCreditPence/100,card:balance.additionCardPence/100};
  if(!addition.listingId||!Number.isFinite(addition.start)||!Number.isFinite(addition.end)||addition.start>=addition.end||!Number.isSafeInteger(addition.qty)||addition.qty<=0)throw Error("Invalid addition funding line");
  const lineFunding=[...booking.checkoutLineFunding,addedFunding];
  const creditSources=[...(booking.checkoutLineCreditSources??[]),...(reservation?.allocations??[]).map((row:any)=>({lineIndex:booking.lineItems.length,creditId:row.creditId,kind:row.kind,amount:row.amountPence/100}))];
  const mergedAllocations=new Map<string,any>();
  for(const row of booking.creditAllocations??[]){
    mergedAllocations.set(String(row.creditId),{...row,amountPence:money(row.amount)});
  }
  const addedByKind={refund:0,earned:0};
  for(const row of reservation?.allocations??[]){
    const id=String(row.creditId),existing=mergedAllocations.get(id);
    if(existing&&existing.kind!==row.kind)throw Error("Credit source kind changed");
    const amountPence=(existing?.amountPence??0)+row.amountPence;
    if(!Number.isSafeInteger(amountPence))throw Error("Combined credit amount is too large");
    mergedAllocations.set(id,{creditId:row.creditId,kind:row.kind,amountPence});
    addedByKind[row.kind as 'refund'|'earned']+=row.amountPence;
    if(!Number.isSafeInteger(addedByKind[row.kind as 'refund'|'earned']))throw Error("Combined credit amount is too large");
  }
  const allocations=[...mergedAllocations.values()].map(({amountPence,...row})=>({...row,amount:amountPence/100}));
  validateFrozenCreditProvenanceV1({lineCredit:lineFunding.map((row:any)=>row.accountCredit),nonItemCredit:balance.nonItemCreditPence/100,allocations,sources:creditSources});
  const canonicalSources=checkoutCreditSources([...lineFunding.map((row:any)=>({accountCredit:row.accountCredit})),{accountCredit:balance.nonItemCreditPence/100}],allocations)
    .map(row=>({...row,lineIndex:row.lineIndex===lineFunding.length?-1:row.lineIndex}));
  const sourceTotals=(rows:any[])=>{const totals=new Map<string,number>();for(const row of rows){const key=JSON.stringify([row.lineIndex,String(row.creditId),row.kind]);totals.set(key,(totals.get(key)??0)+money(row.amount));}return JSON.stringify([...totals.entries()].sort(([left],[right])=>left.localeCompare(right)));};
  const canonicalSourceCompatible=sourceTotals(canonicalSources)===sourceTotals(creditSources);
  const creditAppliedPence=money(booking.creditApplied??0)+balance.additionCreditPence;
  const refundAppliedPence=money(booking.refundCreditApplied??0)+addedByKind.refund;
  const earnedAppliedPence=money(booking.earnedCreditApplied??0)+addedByKind.earned;
  if(!Number.isSafeInteger(creditAppliedPence)||!Number.isSafeInteger(refundAppliedPence)||!Number.isSafeInteger(earnedAppliedPence))throw Error("Combined credit amount is too large");
  const canonicalFunding=checkoutLineAllocation(lineFunding.map((row:any)=>row.gross),[booking.deliveryFee??0],booking.discount??0,booking.membershipCreditApplied??0,(creditAppliedPence-money(booking.membershipCreditApplied??0))/100,booking.sameDayFee?[booking.sameDayFee]:[],rentalDiscountPickupDates(booking.discountAllocationVersion,lineFunding));
  const canonicalLineCompatible=lineFunding.every((row:any,index:number)=>["discount","membershipCredit","accountCredit","card"].every(field=>money(row[field])===money(canonicalFunding[index][field as "discount"|"membershipCredit"|"accountCredit"|"card"])));
  let itemCardPence=0;
  const itemPaymentLedger=lineFunding.map((row:any)=>{
    const card=money(row.card);itemCardPence+=card;
    if(!Number.isSafeInteger(itemCardPence)||requireReceipt&&card>0&&!receipt?.paymentIntentId)throw Error("Item card funding needs reconciliation");
    return {listingId:row.listingId,qty:row.qty,sources:card&&receipt?.paymentIntentId?[{paymentIntentId:receipt.paymentIntentId,amountPence:card}]:[]};
  });
  if(itemCardPence>balance.duePence)throw Error("Item card funding exceeds the replacement receipt");
  return {...balance,lineFunding,creditSources,itemPaymentLedger,allocations,canonicalSourceCompatible,canonicalLineCompatible,creditApplied:creditAppliedPence/100,refundCreditApplied:refundAppliedPence/100,earnedCreditApplied:earnedAppliedPence/100};
}
