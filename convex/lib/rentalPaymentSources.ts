import { assertRentalCreditReservationIntegrity } from "./rentalCreditReservationIntegrity";
import { assertRentalCreditAllocationSources, assertRentalCreditReservationOwner } from "./rentalCreditFunding";
import { rentalOwnedByAccount } from "./rentalAccount";
import { hasCompletePriceAdjustmentLedger } from "./priceAdjustmentSettlement";
import { confirmedDeliverySettlementReceipt } from "./deliverySettlementReceipt";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

type ActiveExchangePaymentSource = {
  paymentIntentId: string;
  maxPaidPence: number;
  securityPence: 0;
  activeExchangePayment: { attemptId: string; proposalId: string };
};

/** Match later exchange funds to the immutable payment and stock-conversion receipts. */
export async function activeExchangePaymentEvidence(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings">, forRevenue = false) {
  const sources: ActiveExchangePaymentSource[] = [];
  const compensations: Array<{ paymentIntentId: string; refundId: string }> = [];
  if (!booking.exchangeRetiredLineSnapshots?.length && !booking.activeExchangeProposalId) return { sources, compensations };
  const proposals = await ctx.db.query("active_exchange_proposals").withIndex("by_booking_created", q => q.eq("bookingId", booking._id)).take(101);
  if (proposals.length > 100) throw Error("Active exchange payment history needs review.");
  const recordedReturns = new Set(booking.exchangeRetiredLineSnapshots?.map(row => row.lineInstanceId));
  if (forRevenue && (recordedReturns.size !== (booking.exchangeRetiredLineSnapshots?.length ?? 0) ||
      booking.activeExchangeProposalId && !proposals.some(proposal => proposal._id === booking.activeExchangeProposalId)))
    throw Error("Active exchange payment history needs review.");
  for (const proposal of proposals) {
    const operation = await ctx.db.query("active_exchange_settlement_operations").withIndex("by_proposal", q => q.eq("proposalId", proposal._id)).unique();
    const observed = forRevenue ? await ctx.db.query("active_exchange_checkout_attempts")
      .withIndex("by_proposal", q => q.eq("proposalId", proposal._id)).unique() : null;
    const downgrade = await ctx.db.query("active_exchange_downgrade_operations")
      .withIndex("by_proposal", q => q.eq("proposalId", proposal._id)).unique();
    if (downgrade?.state === "applied") {
      const [refund, note, stage, conflict] = await Promise.all([
        downgrade.refundId ? ctx.db.get(downgrade.refundId) : null,
        ctx.db.query("active_exchange_downgrade_adjustment_receipts").withIndex("by_operation",q=>q.eq("operationId",downgrade._id)).unique(),
        ctx.db.query("active_exchange_downgrade_conversion_staging").withIndex("by_operation",q=>q.eq("operationId",downgrade._id)).unique(),
        ctx.db.query("active_exchange_downgrade_conflicts").withIndex("by_operation",q=>q.eq("operationId",downgrade._id)).unique(),
      ]);
      if (operation?.state === "applied" || conflict || downgrade.bookingId !== booking._id || downgrade.accountId !== booking.accountId ||
          proposal.accountId !== booking.accountId || proposal.status !== "accepted" || !recordedReturns.delete(proposal.oldLine?.lineInstanceId) ||
          !downgrade.conversionReceipt || stage?.receipt !== downgrade.conversionReceipt || !note || note.managerConversionReceipt !== downgrade.conversionReceipt ||
          note.proposalId !== proposal._id || note.bookingId !== booking._id || note.accountId !== booking.accountId || note.refundId !== downgrade.refundId ||
          note.cardRefundPence !== downgrade.refundPence || note.originalInvoiceNumber !== booking.invoiceSnapshot?.number ||
          !refund || refund.bookingId !== booking._id || refund.status !== "succeeded" || refund.refundAmbiguity || refund.refundStatusConflict ||
          refund.amountPence !== downgrade.refundPence || refund.stripeRefundId !== downgrade.refundAttempts?.[0]?.stripeRefundId ||
          downgrade.refundAttempts?.length !== 1 || downgrade.refundAttempts[0].status !== "succeeded")
        throw Error("Active exchange downgrade revenue needs review.");
      continue; // Refund is in rental_refunds; it is not an additional payment source.
    }
    if (forRevenue && downgrade?.refundAttempts?.length) throw Error("Active exchange downgrade revenue needs review.");
    if (operation?.state !== "applied") {
      if (!forRevenue || (!observed?.paymentIntentId && observed?.state !== "paid" &&
          !observed?.compensationRefund && !operation?.paymentIntentId)) continue;
      const refund = observed?.compensationRefund;
      if (!observed || observed.state !== "paid" || observed.settlementDecision !== "compensate" ||
          !observed.compensationFenceReceipt || observed.compensationHandoverReview ||
          observed.bookingId !== booking._id || observed.accountId !== booking.accountId ||
          proposal.accountId !== booking.accountId || observed.proposalId !== proposal._id ||
          !observed.sessionId || !observed.paymentIntentId || !Number.isSafeInteger(observed.amountPence) || observed.amountPence <= 0 ||
          operation?.paymentIntentId && operation.paymentIntentId !== observed.paymentIntentId ||
          refund?.status !== "succeeded" || refund.paymentIntentId !== observed.paymentIntentId ||
          refund.amountPence !== observed.amountPence || !refund.stripeRefundId)
        throw Error("Active exchange payment is awaiting settlement or compensation.");
      compensations.push({ paymentIntentId: observed.paymentIntentId, refundId: refund.stripeRefundId });
      continue;
    }
    const receipt = await ctx.db.query("active_exchange_adjustment_receipts").withIndex("by_proposal", q => q.eq("proposalId", proposal._id)).unique();
    const payment = operation.checkoutAttemptId ? await ctx.db.get(operation.checkoutAttemptId) : null;
    if (!booking.accountId || proposal.accountId !== booking.accountId || proposal.status !== "accepted" ||
        operation.bookingId !== booking._id || !recordedReturns.delete(proposal.oldLine?.lineInstanceId) ||
        operation.restoredPence !== 0 || !Number.isSafeInteger(operation.deltaPence) || operation.deltaPence <= 0 ||
        !operation.managerConversionReceipt || !receipt || receipt.managerConversionReceipt !== operation.managerConversionReceipt ||
        receipt.settlementId !== operation._id || receipt.bookingId !== booking._id || receipt.accountId !== booking.accountId ||
        receipt.currency !== "GBP" || receipt.cardChargePence !== operation.deltaPence ||
        receipt.originalInvoiceNumber !== booking.invoiceSnapshot?.number || !payment || payment.state !== "paid" ||
        forRevenue && observed?._id !== payment._id ||
        payment.settlementDecision !== "apply" || !!payment.compensationRefund || payment.consentId !== operation.consentId ||
        payment.bookingId !== booking._id || payment.accountId !== booking.accountId || payment.proposalId !== proposal._id ||
        payment.sessionId !== operation.paymentSessionId || !payment.sessionId || payment.amountPence !== operation.deltaPence ||
        !payment.paymentIntentId || payment.paymentIntentId !== operation.paymentIntentId) {
      throw Error("An active equipment exchange payment needs review.");
    }
    sources.push({
      paymentIntentId: payment.paymentIntentId,
      maxPaidPence: payment.amountPence,
      securityPence: 0,
      activeExchangePayment: { attemptId: payment._id, proposalId: proposal._id },
    });
  }
  if (recordedReturns.size) throw Error("An active equipment exchange payment needs review.");
  return { sources, compensations };
}

/** Applied additions belong to the rental; draft replacements become its original payment. */
export async function rentalPaymentSources(ctx: any, b: any) {
  const additions = await ctx.db
    .query("rental_additions")
    .withIndex("by_booking", (q: any) => q.eq("bookingId", b._id))
    .take(101);
  if(additions.length>100)throw Error("Rental addition history needs manual review.");
  const applied = additions.filter(
    (r: any) => r.status === "applied" && r.paymentIntentId,
  );
  if (applied.some((r: any) => (r.membershipFee ?? 0) !== 0))
    throw Error("An addition includes a membership payment and needs payment allocation review.");
  const addedSecurity = applied.reduce(
    (sum: number, r: any) => sum + r.securityCharge,
    0,
  );
  const extensions = await ctx.db.query("booking_change_requests").withIndex("by_booking", (q: any) => q.eq("bookingId", b._id)).take(101);
  if(extensions.length>100)throw Error("Rental extension history needs manual review.");
  const priceChanges=await ctx.db.query("rental_price_adjustments").withIndex("by_booking",(q:any)=>q.eq("bookingId",b._id)).take(101);
  if(priceChanges.length>100||!hasCompletePriceAdjustmentLedger(b,priceChanges))throw Error("Rental price history needs manual review.");
  const deliveryQuotes=await ctx.db.query("rental_delivery_quotes").withIndex("by_booking",(q:any)=>q.eq("bookingId",b._id)).take(101);
  if(deliveryQuotes.length>100)throw Error("Rental delivery history needs manual review.");
  const deliverySources: {paymentIntentId:string;maxPaidPence:number;securityPence:0}[] = [];
  for (const quote of deliveryQuotes as Doc<"rental_delivery_quotes">[]) {
    if (quote.status !== "paid") continue;
    const receipt = await confirmedDeliverySettlementReceipt(ctx, quote);
    if (!receipt || (b.accountId && b.accountId !== receipt.accountId)) throw Error("Rental delivery history needs manual review.");
    if (receipt.cardPaidPence > 0 && quote.paymentIntentId) deliverySources.push({
      paymentIntentId: quote.paymentIntentId, maxPaidPence: receipt.cardPaidPence, securityPence: 0,
    });
  }
  const swaps=await ctx.db.query("rental_item_swaps").withIndex("by_booking",(q:any)=>q.eq("bookingId",b._id)).take(101);
  if(swaps.length>100)throw Error("Rental equipment change history needs manual review.");
  const paidSwaps=swaps.filter((row:any)=>row.status==="applied"&&row.quote?.deltaPence>0);
  const swapSources=paidSwaps.flatMap((row:any)=>{
    const delta=row.quote.deltaPence, credit=row.creditAppliedPence??0, card=row.cardDuePence??(credit===0?delta:undefined);
    if(!Number.isSafeInteger(delta)||!Number.isSafeInteger(credit)||credit<0||!Number.isSafeInteger(card)||card<0||card+credit!==delta||(card>0&&!row.paymentIntentId)||(card===0&&row.paymentIntentId))throw Error("An equipment change payment needs manual review.");
    return card>0?[{paymentIntentId:row.paymentIntentId,maxPaidPence:card,securityPence:0}]:[];
  });
  const { sources: exchangeSources } = await activeExchangePaymentEvidence(ctx, b);
  const sources = [
    ...(b.stripePaymentIntentId
      ? [
          {
            paymentIntentId: b.stripePaymentIntentId,
            ...(b.rentalPaidPence !== undefined ? { maxPaidPence: b.rentalPaidPence } : {}),
            securityPence: Math.round(
              Math.max(0, b.depositAmount - addedSecurity) * 100,
            ),
          },
        ]
      : []),
    ...priceChanges.filter((r:any)=>r.status==="applied"&&r.paymentIntentId).map((r:any)=>({paymentIntentId:r.paymentIntentId,maxPaidPence:Math.round(r.delta*100),securityPence:0})),
    ...applied.map((r: any) => ({
      paymentIntentId: r.paymentIntentId,
      maxPaidPence: r.cardPaidPence ?? Math.max(0, Math.round((r.lineTotal + r.securityCharge + (r.membershipFee ?? 0)) * 100) - (r.creditAppliedPence ?? 0)),
      securityPence: Math.round(r.securityCharge * 100),
    })),
    ...extensions.filter((r: any) => r.type === "extend" && r.status === "applied" && r.paymentIntentId).map((r: any) => ({ paymentIntentId:r.paymentIntentId, maxPaidPence:r.cardPaidPence??r.cardDuePence??Math.max(0,Math.round((r.priceDelta-(r.creditAppliedPence??0)/100)*100)), securityPence:0 })),
    ...deliverySources,
    ...swapSources,
    ...exchangeSources,
  ];
  const seen = new Set<string>();
  return sources.filter((p) => {
    if (seen.has(p.paymentIntentId))
      throw Error("Duplicate rental payment source");
    seen.add(p.paymentIntentId);
    return true;
  });
}

export async function rentalCreditSources(ctx:any,b:any){
  const rows=await ctx.db.query("rental_credit_reservations").withIndex("by_booking",(q:any)=>q.eq("bookingId",b._id)).take(101);
  if(rows.length>100)throw Error("Rental account-credit history needs manual review.");
  const consumed=rows.filter((row:any)=>row.state==="consumed");
  if(consumed.reduce((sum:number,row:any)=>sum+(Array.isArray(row.allocations)?row.allocations.length:0),0)>500)throw Error("Rental account-credit sources need review.");
  for(const row of consumed){
    assertRentalCreditReservationIntegrity(row);
    if(row.allocations.length>500)throw Error("Rental account-credit sources need review.");
    await assertRentalCreditReservationOwner(ctx,row);
    const account=await ctx.db.get(row.accountId);
    if(!account||!await rentalOwnedByAccount(ctx,b,account))throw Error("The rental account-credit reservation belongs to another account. Review before cancellation.");
    await assertRentalCreditAllocationSources(ctx,row);
  }
  return consumed.filter((row:any)=>row.amountPence-(row.restoredPence??0)>0).map((row:any)=>({reservationId:row._id,operationType:row.operationType,operationId:row.operationId,amountPence:row.amountPence-(row.restoredPence??0),originalAmountPence:row.amountPence,restoredPence:row.restoredPence??0,allocations:row.allocations}));
}
