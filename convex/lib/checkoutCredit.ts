import { creditDebit, creditRemainingPence, usableCredit, membershipCreditDebt } from "./creditLedger";
import { assertRentalCreditReservationIntegrity } from "./rentalCreditReservationIntegrity";
export function isGbpCredit(c:any){return c.currency===undefined||typeof c.currency==="string"&&c.currency.toUpperCase()==="GBP";}
export function creditKind(c:any):"refund"|"earned" {
  if(c.kind)return c.kind;
  if(c.membershipGrantId||c.membershipInvoiceId)return "earned";
  return /^(late_cancellation|consented_full_credit|rental_refund|cash_refund):/.test(c.reason??"")?"refund":"earned";
}
async function reservedOperationAmounts(ctx:any,accountId:any,operations:any[],known:any[]=[]){
  const reserved=new Map<string,number>(),sources=new Map<string,any>(known.map((credit:any)=>[String(credit._id),credit]));
  for(const operation of operations){
    assertRentalCreditReservationIntegrity(operation);
    if(await isFoldedDraftCreditReservation(ctx,operation,accountId))continue;
    for(const allocation of operation.allocations){
      const id=String(allocation.creditId),amount=(reserved.get(id)??0)+allocation.amountPence;
      if(!Number.isSafeInteger(amount))throw Error("Account-credit reservation needs reconciliation.");
      reserved.set(id,amount);
      if(reserved.size>500)throw Error("Account-credit reservations need reconciliation.");
      const source:any=sources.get(id)??await ctx.db.get(id);
      if(!source||!isGbpCredit(source)||String(source.accountId)!==String(accountId)||creditKind(source)!==allocation.kind||String(source.membershipGrantId??"")!==String(allocation.membershipGrantId??"")||String(source.membershipInvoiceId??"")!==String(allocation.membershipInvoiceId??""))throw Error("Account-credit reservation needs reconciliation.");
      sources.set(id,source);
    }
  }
  return reserved;
}

/** A draft-addition reservation is folded into the booking's checkout allocations after payment.
 * Validate that link before excluding it from operation-level reservation totals; malformed
 * records fail closed and cannot be counted twice or silently freed for another checkout. */
export async function isFoldedDraftCreditReservation(ctx:any,operation:any,accountId?:any){
  if(!operation?.checkoutFundingBookingId)return false;
  assertRentalCreditReservationIntegrity(operation);
  const booking=await ctx.db.get(operation.checkoutFundingBookingId),marker=booking?.draftCreditSettlement;
  const additionId=ctx.db.normalizeId("rental_additions",operation.operationId),addition=additionId?await ctx.db.get(additionId):null;
  if(!booking||!marker||marker.version!==1||marker.state!=="reserved"||String(marker.reservationId)!==String(operation._id)||String(marker.additionId)!==String(addition?._id)||String(operation.checkoutFundingBookingId)!==String(booking._id)||operation.operationType!=="addition"||String(operation.bookingId)!==String(booking._id)||String(operation.accountId)!==String(booking.accountId)||accountId!==undefined&&String(operation.accountId)!==String(accountId)||operation.state!=="reserved"||!addition?.draftReplacement||addition.status!=="applied_draft"||String(addition.bookingId)!==String(booking._id)||String(addition.creditReservationId)!==String(operation._id)||addition.creditOptIn!==true||addition.creditAppliedPence!==operation.amountPence||marker.creditAppliedPence!==operation.amountPence||marker.sessionId!==addition.sessionId||marker.sessionId!==booking.stripeCheckoutSessionId||marker.paymentIntentId!==addition.paymentIntentId||marker.amountTotalPence!==addition.draftPaymentReceipt?.amountTotalPence||addition.draftPaymentReceipt?.sessionId!==marker.sessionId||addition.draftPaymentReceipt?.paymentIntentId!==marker.paymentIntentId||booking.checkoutCreditState==="spent"||booking.paidConfirmedAt!=null||!(booking.status==="pending_payment"||booking.status==="pending_verification")||!Array.isArray(booking.lineItems)||!Array.isArray(booking.checkoutLineFunding)||booking.lineItems.length!==booking.checkoutLineFunding.length||!booking.lineItems.length)
    throw Error("Folded checkout credit needs reconciliation.");
  const lineIndex=booking.lineItems.length-1,line=booking.lineItems[lineIndex],funding=booking.checkoutLineFunding[lineIndex];
  if(String(line.listingId)!==String(addition.listingId)||line.start!==addition.start||line.end!==addition.end||line.qty!==addition.qty||String(funding.listingId)!==String(addition.listingId)||funding.start!==addition.start||funding.end!==addition.end||funding.qty!==addition.qty||Math.round((funding.accountCredit??0)*100)!==operation.amountPence)
    throw Error("Folded checkout line funding needs reconciliation.");
  const lineSources=(booking.checkoutLineCreditSources??[]).filter((row:any)=>row.lineIndex===lineIndex),sourceTotals=new Map<string,number>();
  for(const row of lineSources){const key=`${String(row.creditId)}:${row.kind}`,amount=Math.round(row.amount*100);if(!Number.isSafeInteger(amount)||amount<=0)throw Error("Folded checkout credit sources need reconciliation.");sourceTotals.set(key,(sourceTotals.get(key)??0)+amount);}
  const reservationTotals=new Map<string,number>();
  for(const row of operation.allocations){const key=`${String(row.creditId)}:${row.kind}`;reservationTotals.set(key,(reservationTotals.get(key)??0)+row.amountPence);}
  if(JSON.stringify([...sourceTotals].sort(([a],[b])=>a.localeCompare(b)))!==JSON.stringify([...reservationTotals].sort(([a],[b])=>a.localeCompare(b))))throw Error("Folded checkout credit sources need reconciliation.");
  return true;
}
async function addCheckoutReservations(ctx:any,accountId:any,bookings:any[],reserved:Map<string,number>){
  let legacy=0;
  for(const booking of bookings){
    const total=booking.creditApplied??0,membership=booking.membershipCreditApplied??0;
    const totalPence=Math.round(total*100),membershipPence=Math.round(membership*100);
    if(!Number.isFinite(total)||!Number.isFinite(membership)||!Number.isSafeInteger(totalPence)||!Number.isSafeInteger(membershipPence)||totalPence<0||membershipPence<0||membershipPence>totalPence||Math.abs(total*100-totalPence)>1e-7||Math.abs(membership*100-membershipPence)>1e-7)throw Error("Checkout account-credit reservation needs reconciliation.");
    const need=totalPence-membershipPence;
    if(!Array.isArray(booking.creditAllocations)){
      legacy+=need;
      if(!Number.isSafeInteger(legacy))throw Error("Checkout account-credit reservation needs reconciliation.");
      continue;
    }
    let sum=0;const seen=new Set<string>();
    for(const allocation of booking.creditAllocations){
      const id=String(allocation.creditId),amount=Math.round(allocation.amount*100);
      if(!allocation.creditId||seen.has(id)||!Number.isFinite(allocation.amount)||!Number.isSafeInteger(amount)||amount<=0||Math.abs(allocation.amount*100-amount)>1e-7)throw Error("Checkout account-credit reservation needs reconciliation.");
      const source=await ctx.db.get(allocation.creditId);
      if(!source||!isGbpCredit(source)||String(source.accountId)!==String(accountId)||creditKind(source)!==allocation.kind)throw Error("Checkout account-credit reservation needs reconciliation.");
      seen.add(id);sum+=amount;
      const aggregate=(reserved.get(id)??0)+amount;
      if(!Number.isSafeInteger(sum)||!Number.isSafeInteger(aggregate))throw Error("Checkout account-credit reservation needs reconciliation.");
      reserved.set(id,aggregate);
    }
    if(sum!==need)throw Error("Checkout account-credit reservation needs reconciliation.");
  }
  return legacy;
}
export async function creditReservationsFit(ctx:any,account:any,sourceIds:string[],includedBooking?:any){
  const email=typeof account?.email==="string"?account.email.trim().toLowerCase():"";
  if(!account?._id||!email)return false;
  const groups=await Promise.all([
    ctx.db.query("bookings").withIndex("by_account_status",(q:any)=>q.eq("accountId",account._id).eq("status","pending_payment")).take(101),
    ctx.db.query("bookings").withIndex("by_guestEmail_status",(q:any)=>q.eq("guestEmail",email).eq("status","pending_payment")).take(101),
    ctx.db.query("bookings").withIndex("by_account_status",(q:any)=>q.eq("accountId",account._id).eq("status","pending_verification")).take(101),
    ctx.db.query("bookings").withIndex("by_guestEmail_status",(q:any)=>q.eq("guestEmail",email).eq("status","pending_verification")).take(101),
    ctx.db.query("rental_credit_reservations").withIndex("by_account_state",(q:any)=>q.eq("accountId",account._id).eq("state","reserved")).take(501),
  ]);
  if(groups.slice(0,4).some((rows:any[])=>rows.length>100)||groups[4].length>500)return false;
  const pending=[...new Map([...(includedBooking?[includedBooking]:[]),...groups.slice(0,4).flat().filter((other:any)=>(!other.accountId||String(other.accountId)===String(account._id))&&(other.status==="pending_payment"||other.checkoutCreditState!=="spent"&&!other.paidConfirmedAt))].map((other:any)=>[String(other._id),other])).values()];
  if(pending.length>100)return false;
  try{
    const reserved=await reservedOperationAmounts(ctx,account._id,groups[4]);
    if(await addCheckoutReservations(ctx,account._id,pending,reserved))return false;
    for(const id of new Set(sourceIds)){const credit=await ctx.db.get(id);if(!credit||creditRemainingPence(credit)<(reserved.get(String(id))??0))return false;}
  }catch{return false;}
  return true;
}
export function checkoutCreditSpentPence(booking:any){
  const applied=booking?.creditApplied??0,pence=Math.round(applied*100);
  if(!Number.isFinite(applied)||applied<0||!Number.isSafeInteger(pence)||Math.abs(applied*100-pence)>1e-7)throw Error("Checkout account-credit amount needs reconciliation.");
  return booking?.checkoutCreditState==="unspent"&&!booking?.paidConfirmedAt?0:pence;
}
export function checkoutMembershipCreditSpentPence(booking:any){
  const applied=booking?.membershipCreditApplied??0,pence=Math.round(applied*100);
  if(!Number.isFinite(applied)||applied<0||!Number.isSafeInteger(pence)||Math.abs(applied*100-pence)>1e-7)throw Error("Checkout membership-credit amount needs reconciliation.");
  return Math.min(checkoutCreditSpentPence(booking),pence);
}
/** Per-source reservations prevent a refund balance from reserving promotional money. */
export async function availableCreditRows(ctx:any,accountId:any){
  const account=await ctx.db.get(accountId);if(!account)return [];
  const now=Date.now(),all=await ctx.db.query("credits").withIndex("by_account_status",(q:any)=>q.eq("accountId",accountId).eq("status","active")).take(501);
  if(all.length>500)throw Error("Account credit history needs an administrator review before another checkout.");
  const rows=all.filter((c:any)=>isGbpCredit(c)&&Number.isFinite(c.createdAt)&&c.createdAt<=now&&c.expiresAt>now).sort((a:any,b:any)=>a.expiresAt-b.expiresAt||String(a._id).localeCompare(String(b._id)));
  const [linked,legacyBookings,verifiedLinked,verifiedLegacy,operationReservations]=await Promise.all([
   ctx.db.query("bookings").withIndex("by_account_status",(q:any)=>q.eq("accountId",accountId).eq("status","pending_payment")).take(101),
   ctx.db.query("bookings").withIndex("by_guestEmail_status",(q:any)=>q.eq("guestEmail",account.email.trim().toLowerCase()).eq("status","pending_payment")).take(101),
   ctx.db.query("bookings").withIndex("by_account_status",(q:any)=>q.eq("accountId",accountId).eq("status","pending_verification")).take(101),
   ctx.db.query("bookings").withIndex("by_guestEmail_status",(q:any)=>q.eq("guestEmail",account.email.trim().toLowerCase()).eq("status","pending_verification")).take(101),
   ctx.db.query("rental_credit_reservations").withIndex("by_account_state",(q:any)=>q.eq("accountId",accountId).eq("state","reserved")).take(501),
  ]);
  if([linked,legacyBookings,verifiedLinked,verifiedLegacy].some(rows=>rows.length>100)||operationReservations.length>500)throw Error("Open checkouts need reconciliation before another credit payment.");
  const awaiting=[...verifiedLinked,...verifiedLegacy.filter((b:any)=>b.accountId==null)].filter((b:any)=>b.checkoutCreditState!=="spent"&&!b.paidConfirmedAt);
  const pending=[...new Map([...linked,...legacyBookings.filter((b:any)=>b.accountId==null),...awaiting].map((b:any)=>[String(b._id),b])).values()];
  const reserved=await reservedOperationAmounts(ctx,accountId,operationReservations,all);
  let legacy=await addCheckoutReservations(ctx,accountId,pending,reserved);
  const available=rows.map((c:any)=>({ ...c,kind:creditKind(c),availablePence:Math.max(0,Math.round(usableCredit(c)*100)-Math.max(0,(reserved.get(c._id)??0)-(c.revokedPendingPence??0))) }));
  if(legacy&&new Set(available.filter((c:any)=>c.availablePence>0).map((c:any)=>c.kind)).size>1)throw Error("Account-credit reservation needs reconciliation.");
  return available.map((c:any)=>{
    const take=Math.min(c.availablePence,legacy);legacy-=take;
    return {...c,availablePence:c.availablePence-take};
  });
}
export async function creditPlan(ctx:any,accountId:any,refund:number,earned:number){
  const need={refund:Math.round(refund*100),earned:Math.round(earned*100)};
  if(!Number.isFinite(refund)||!Number.isFinite(earned)||!Number.isSafeInteger(need.refund)||!Number.isSafeInteger(need.earned)||need.refund<0||need.earned<0||Math.abs(refund*100-need.refund)>1e-7||Math.abs(earned*100-need.earned)>1e-7)throw Error("Account-credit amount needs reconciliation.");
  const rows=await availableCreditRows(ctx,accountId),plan:any[]=[];
  for(const c of rows){const take=Math.min(c.availablePence,need[c.kind as "refund"|"earned"]);if(take>0){plan.push({creditId:c._id,amount:take/100,kind:c.kind});need[c.kind as "refund"|"earned"]-=take;}}
  if(need.refund>0||need.earned>0)throw Error("Your available credit changed. Review the updated total before paying.");
  return plan;
}

export async function checkoutCreditReadyForConfirmation(ctx:any,booking:any){
  const total=booking.creditApplied??0,membership=booking.membershipCreditApplied??0;
  if(!Number.isFinite(total)||!Number.isFinite(membership)||total<0||membership<0||Math.abs(total*100-Math.round(total*100))>1e-7||Math.abs(membership*100-Math.round(membership*100))>1e-7)return false;
  const need=Math.round(total*100)-Math.round(membership*100);
  if(!Number.isSafeInteger(need)||need<0)return false;
  if(need===0)return !Array.isArray(booking.creditAllocations)||booking.creditAllocations.length===0;
  const email=typeof booking.guestEmail==="string"?booking.guestEmail.trim().toLowerCase():"";
  if(!email)return false;
  const account=await ctx.db.query("accounts").withIndex("by_email",(q:any)=>q.eq("email",email)).first();
  if(!account||booking.accountId&&String(booking.accountId)!==String(account._id))return false;
  try{await addCheckoutReservations(ctx,account._id,[booking],new Map());}catch{return false;}
  if(Array.isArray(booking.creditAllocations)){
    let sum=0;const ids=new Set<string>();
    for(const allocation of booking.creditAllocations){
      const amount=Math.round(allocation.amount*100),id=String(allocation.creditId);
      if(!Number.isSafeInteger(amount)||amount<=0||ids.has(id))return false;
      ids.add(id);sum+=amount;
      const credit=await ctx.db.get(allocation.creditId);
      if(!credit||credit.status!=="active"||String(credit.accountId)!==String(account._id)||!Number.isFinite(booking._creationTime)||!Number.isFinite(credit.createdAt)||!Number.isFinite(credit.expiresAt)||credit.createdAt>booking._creationTime||credit.expiresAt<=booking._creationTime)return false;
      try{if(creditRemainingPence(credit)<amount)return false;}catch{return false;}
    }
    if(!Number.isSafeInteger(sum)||sum!==need)return false;
    return creditReservationsFit(ctx,account,booking.creditAllocations.map((allocation:any)=>String(allocation.creditId)),booking);
  }
  const groups=await Promise.all([
    ctx.db.query("bookings").withIndex("by_account_status",(q:any)=>q.eq("accountId",account._id).eq("status","pending_payment")).take(101),
    ctx.db.query("bookings").withIndex("by_guestEmail_status",(q:any)=>q.eq("guestEmail",email).eq("status","pending_payment")).take(101),
    ctx.db.query("bookings").withIndex("by_account_status",(q:any)=>q.eq("accountId",account._id).eq("status","pending_verification")).take(101),
    ctx.db.query("bookings").withIndex("by_guestEmail_status",(q:any)=>q.eq("guestEmail",email).eq("status","pending_verification")).take(101),
    ctx.db.query("rental_credit_reservations").withIndex("by_account_state",(q:any)=>q.eq("accountId",account._id).eq("state","reserved")).take(501),
  ]);
  if(groups.slice(0,4).some((rows:any[])=>rows.length>100)||groups[4].length)return false;
  if(groups.slice(0,4).flat().some((other:any)=>String(other._id)!==String(booking._id)&&(!other.accountId||String(other.accountId)===String(account._id))&&(other.creditApplied??0)>(other.membershipCreditApplied??0)&&(other.status==="pending_payment"||other.checkoutCreditState!=="spent"&&!other.paidConfirmedAt)))return false;
  const rows=await ctx.db.query("credits").withIndex("by_account_status",(q:any)=>q.eq("accountId",account._id).eq("status","active")).take(501);
  if(rows.length>500)return false;
  try{
    const eligible=rows.filter((credit:any)=>isGbpCredit(credit)&&credit.createdAt<=booking._creationTime&&credit.expiresAt>booking._creationTime);
    const funded=eligible.map((credit:any)=>({credit,amount:creditRemainingPence(credit)})).filter((row:any)=>row.amount>0);
    if(new Set(funded.map((row:any)=>creditKind(row.credit))).size>1)return false;
    return funded.reduce((sum:number,row:any)=>sum+row.amount,0)>=need;
  }catch{return false;}
}

export async function consumeCheckoutCredit(ctx:any,booking:any,account:any){
  const total=booking.creditApplied??0,membership=booking.membershipCreditApplied??0;
  const totalPence=Math.round(total*100),membershipPence=Math.round(membership*100);
  if(!Number.isFinite(total)||!Number.isFinite(membership)||!Number.isSafeInteger(totalPence)||!Number.isSafeInteger(membershipPence)||totalPence<0||membershipPence<0||membershipPence>totalPence||Math.abs(total*100-totalPence)>1e-7||Math.abs(membership*100-membershipPence)>1e-7)throw Error("Checkout credit needs reconciliation.");
  let need=totalPence-membershipPence;
  if(!need)return;
  if(!account||booking.accountId&&String(booking.accountId)!==String(account._id))throw Error("Checkout credit account changed.");
  const frozen=booking.creditAllocations;
  const legacy=Array.isArray(frozen)?[]:await ctx.db.query("credits").withIndex("by_account_status",(query:any)=>query.eq("accountId",account._id).eq("status","active")).take(501);
  if(legacy.length>500)throw Error("Checkout credit sources need reconciliation.");
  const rows=Array.isArray(frozen)?await Promise.all(frozen.map(async (allocation:any)=>({credit:await ctx.db.get(allocation.creditId),amount:Math.round(allocation.amount*100),allocation}))):
    legacy.filter((credit:any)=>isGbpCredit(credit)&&credit.createdAt<=booking._creationTime&&credit.expiresAt>booking._creationTime&&credit.remaining>0).sort((left:any,right:any)=>left.expiresAt-right.expiresAt).map((credit:any)=>({credit,amount:creditRemainingPence(credit)}));
  if(rows.length>500)throw Error("Checkout credit sources need reconciliation.");
  if(!Array.isArray(frozen)&&new Set(rows.map((row:any)=>creditKind(row.credit))).size>1)throw Error("Checkout credit sources need reconciliation.");
  let debtPence=0;const debits:any[]=[],seen=new Set<string>();
  for(const row of rows){
    if(!need)break;
    const credit=row.credit,id=String(credit?._id??"");
    if(!credit||seen.has(id)||credit.status!=="active"||!isGbpCredit(credit)||String(credit.accountId)!==String(account._id)||!Number.isFinite(credit.createdAt)||!Number.isFinite(credit.expiresAt)||!Number.isFinite(booking._creationTime)||credit.createdAt>booking._creationTime||credit.expiresAt<=booking._creationTime||!Number.isSafeInteger(row.amount)||row.amount<=0||row.allocation&&(Math.abs(row.allocation.amount*100-row.amount)>1e-7||creditKind(credit)!==row.allocation.kind))throw Error("Reserved credit source changed.");
    seen.add(id);
    const amount=Math.min(row.amount,need),debit=creditDebit(credit,amount/100);
    if(row.allocation&&amount!==row.amount)throw Error("Reserved credit allocation changed.");
    debits.push({id:credit._id,patch:debit.patch});debtPence+=debit.debtPence;need-=amount;
  }
  if(need||Array.isArray(frozen)&&debits.length!==frozen.length||!Number.isSafeInteger(debtPence))throw Error("Reserved credit allocation is incomplete.");
  const nextDebt=membershipCreditDebt(account,debtPence);
  for(const debit of debits)await ctx.db.patch(debit.id,debit.patch);
  if(debtPence)await ctx.db.patch(account._id,{membershipCreditDebtPence:nextDebt});
}

/** Debit and mark the checkout in the same mutation, including on confirmation retries. */
export async function settleCheckoutCreditOnce(ctx:any,bookingId:any,account:any){
  const booking=await ctx.db.get(bookingId);
  if(!booking)throw Error("Checkout credit booking needs reconciliation.");
  if(booking.checkoutCreditState==="spent")return false;
  if(booking.paidConfirmedAt||!["pending_payment","pending_verification"].includes(booking.status)||
      booking.checkoutCreditState!==undefined&&booking.checkoutCreditState!=="unspent")
    throw Error("Checkout credit settlement needs reconciliation.");
  await consumeCheckoutCredit(ctx,booking,account);
  await ctx.db.patch(bookingId,{checkoutCreditState:"spent"});
  return true;
}

export async function reconcileReleasedCredit(ctx:any,booking:any){
  if(!booking.creditAllocations?.length&&!(booking.creditApplied>0))return;
  const account=booking.accountId?await ctx.db.get(booking.accountId):await ctx.db.query("accounts").withIndex("by_email",(q:any)=>q.eq("email",(booking.guestEmail??"").trim().toLowerCase())).first();
  if(!account)return;
  const groups=await Promise.all([
    ctx.db.query("bookings").withIndex("by_account_status",(q:any)=>q.eq("accountId",account._id).eq("status","pending_payment")).take(101),
    ctx.db.query("bookings").withIndex("by_guestEmail_status",(q:any)=>q.eq("guestEmail",account.email.trim().toLowerCase()).eq("status","pending_payment")).take(101),
    ctx.db.query("bookings").withIndex("by_account_status",(q:any)=>q.eq("accountId",account._id).eq("status","pending_verification")).take(101),
    ctx.db.query("bookings").withIndex("by_guestEmail_status",(q:any)=>q.eq("guestEmail",account.email.trim().toLowerCase()).eq("status","pending_verification")).take(101),
  ]);
  const operations=await ctx.db.query("rental_credit_reservations").withIndex("by_account_state",(q:any)=>q.eq("accountId",account._id).eq("state","reserved")).take(501);
  if(groups.some(rows=>rows.length>100)||operations.length>500)return;
  const open=[...new Map([...groups[0],...groups[1].filter((b:any)=>b.accountId==null),...groups[2],...groups[3].filter((b:any)=>b.accountId==null)].filter((b:any)=>b.status==="pending_payment"||b.checkoutCreditState!=="spent"&&!b.paidConfirmedAt).map((b:any)=>[String(b._id),b])).values()] as any[];
  let reserved:Map<string,number>;
  try{reserved=await reservedOperationAmounts(ctx,account._id,operations);}catch{return;}
  let legacy:number;
  try{legacy=await addCheckoutReservations(ctx,account._id,open,reserved);}catch{return;}
  // Legacy checkouts have no per-source allocation. Account for their total once
  // across all frozen sources, after protecting exact reservations. Restricting
  // the scan to the released booking's sources strands legacy reversals forever.
  const sources=await ctx.db.query("credits").withIndex("by_account_status",(q:any)=>q.eq("accountId",account._id).eq("status","active")).take(501);
  if(sources.length>500)return;
  const balances:any[]=[];
  try{
    for(const source of sources){
      const remaining=creditRemainingPence(source),frozen=source.revokedPendingPence??0;
      if(frozen>0)balances.push({source,remaining,frozen,exact:Math.min(frozen,Math.max(0,(reserved.get(String(source._id))??0)-(remaining-frozen)))});
    }
  }catch{return;}
  // A legacy reservation can protect frozen credit only once, even when it
  // spans several sources. Keep the unassigned portion protected conservatively.
  const updates:any[]=[];
  for(const {source,remaining,frozen,exact} of balances){
    const legacyProtected=Math.min(legacy,frozen-exact);legacy-=legacyProtected;
    const release=frozen-exact-legacyProtected;
    if(release>0)updates.push({id:source._id,patch:{remaining:(remaining-release)/100,revokedPendingPence:frozen-release,...(remaining===release?{status:"spent"}:{})}});
  }
  for(const update of updates)await ctx.db.patch(update.id,update.patch);
}
