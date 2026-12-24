"use node";
import { returnedRefundBalance } from "./lib/failedRefundBalance";
import Stripe from "stripe";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { recoverApprovedRefund, RefundReviewRequired, type RefundReceipt } from "./lib/approvedRefund";
import { remainingRentalPayment } from "./lib/rentalStripeBalance";
import { rentalRefundPlan } from "./lib/rentalPaymentPlan";
import { swapAuthorityAvailable } from "./lib/rentalSwapAuthority";
import { ASYNC_PAYMENT_FAILURE_RETRY_ERROR } from "./rentalSwapState";
import { approvedStripeCheckoutUrl } from "../src/lib/chatLinks";
import { assertSwapRefundIdentity } from "./lib/swapRefundIdentity";
import type { Doc } from "./_generated/dataModel";

function stripe() {
  if (!process.env.STRIPE_SECRET_KEY) throw Error("Stripe is not configured.");
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

function cardDuePence(swap:any):number {
  const delta=swap?.quote?.deltaPence,credit=swap?.creditAppliedPence??0;
  if(!Number.isSafeInteger(delta)||!Number.isSafeInteger(credit)||credit<0||credit>Math.max(0,delta))throw Error("The accepted equipment credit allocation needs review.");
  const expected=Math.max(0,delta-credit),due=swap.cardDuePence??expected;
  if(!Number.isSafeInteger(due)||due!==expected||credit>0&&!swap.creditOptIn)throw Error("The accepted equipment payment allocation needs review.");
  return due;
}

async function inspectAmbiguousRefundAttempts(ctx:any, client:Stripe, swap:any, job:any) {
  const ambiguity=job.refundAmbiguity,paymentIntentId=ambiguity?.paymentIntentId;
  const allocation=job.allocations?.find((row:any)=>row.paymentIntentId===paymentIntentId);
  const attempts=(job.refundReceipts??[]).filter((row:any)=>row.paymentIntentId===paymentIntentId).sort((a:any,b:any)=>a.attemptedAt-b.attemptedAt);
  if(!ambiguity||!allocation||!attempts.length)throw Error("The conflicting Stripe receipt history is incomplete.");
  const checked=[];
  for(const attempt of attempts){
    const metadata={rentalRefundId:String(job._id),rentalPaymentIntent:paymentIntentId,bookingId:String(swap.bookingId),...(attempt.attemptKey?{rentalRefundAttempt:attempt.attemptKey}:{})};
    const persist=async(receipt:RefundReceipt)=>ctx.runMutation(internal.rentalOperations.recordRefundReceipt,{id:job._id,receipt});
    const recovered=await recoverApprovedRefund(client,attempt,{currency:"GBP",now:Date.now(),maxRefunds:100,readOnly:true,persist,idempotencyKey:`dbc-swap-refund-${job._id}-${paymentIntentId}${attempt.attemptKey?`-${attempt.attemptKey}`:""}`,metadata});
    let status=recovered.status;
    if(recovered.stripeRefundId){
      const provider=await client.refunds.retrieve(recovered.stripeRefundId);
      const providerPayment=typeof provider.payment_intent==="string"?provider.payment_intent:provider.payment_intent?.id;
      if(provider.id!==recovered.stripeRefundId||providerPayment!==paymentIntentId||provider.amount!==allocation.amountPence||provider.currency!=="gbp"||provider.metadata?.rentalRefundId!==String(job._id)||provider.metadata?.rentalPaymentIntent!==paymentIntentId||provider.metadata?.bookingId!==String(swap.bookingId)||(attempt.attemptKey?provider.metadata?.rentalRefundAttempt!==attempt.attemptKey:!!provider.metadata?.rentalRefundAttempt))throw Error("A Stripe attempt does not match this equipment refund. Keep it locked for review.");
      status=provider.status==="succeeded"?"succeeded":provider.status==="failed"||provider.status==="canceled"?"failed":provider.status==="pending"?"pending":"unknown";
      const current={...recovered,stripeRefundId:provider.id,status:status as RefundReceipt["status"]};
      await persist(current);
      await ctx.runMutation(internal.rentalOperations.recordRefundPart,{id:job._id,paymentIntentId,stripeRefundId:provider.id,status,attemptKey:attempt.attemptKey});
    }
    checked.push({stripeRefundId:recovered.stripeRefundId??null,attemptKey:attempt.attemptKey??null,status});
  }
  const successes=checked.filter((row:any)=>row.status==="succeeded");
  return {paymentIntentId,attempts:checked,canResolve:checked.length===attempts.length&&checked.every((row:any)=>["succeeded","failed"].includes(row.status))&&successes.length===1&&successes[0].stripeRefundId===ambiguity.successfulRefundId&&(successes[0].attemptKey??undefined)===(ambiguity.successfulAttemptKey??undefined),multipleSucceeded:successes.length>1};
}

export const syncFailedRefundReview = action({
  args: { token: v.string(), id: v.id("rental_item_swaps") },
  handler: async (ctx, args): Promise<{
    status: string;
    refunds: Array<{ id: string; amountPence: number; status: string; failureReason?: string; dashboardUrl: string }>;
    readyToResume: boolean;
    newRefundCreated: boolean;
    ambiguity?: {paymentIntentId:string;attempts:Array<{stripeRefundId:string|null;attemptKey:string|null;status:string}>;canResolve:boolean;multipleSucceeded:boolean};
  }> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, {
      token: args.token,
      fn: "rentalSwapPayments.syncFailedRefundReview",
    });
    const context = await ctx.runQuery(internal.rentalSwapState.context, { id: args.id });
    const swap = context?.swap;
    if (!swap || swap.status !== "review" || !swap.refundJobId)
      throw Error("This equipment change has no failed refund to review.");

    const job = await ctx.runQuery(internal.rentalOperations.refundJob, { id: swap.refundJobId });
    if (!job) throw Error("The equipment refund is not linked to this change. Keep it locked for review.");
    assertSwapRefundIdentity(swap,job);
    if(job.refundAmbiguity){
      const ambiguity=await inspectAmbiguousRefundAttempts(ctx,stripe(),swap,job);
      const refunds=ambiguity.attempts.filter((row:any)=>row.stripeRefundId).map((row:any)=>({id:row.stripeRefundId,amountPence:job.allocations?.find((allocation:any)=>allocation.paymentIntentId===ambiguity.paymentIntentId)?.amountPence??0,status:row.status,dashboardUrl:`https://dashboard.stripe.com/refunds/${encodeURIComponent(row.stripeRefundId)}`}));
      return {status:"needs_review",refunds,readyToResume:false,newRefundCreated:false,ambiguity};
    }
    const failedParts = job.parts?.filter((part: any) => part.status === "failed") ?? [];
    if (!failedParts.length)
      return { status: job.status, refunds: [], readyToResume: job.status === "succeeded", newRefundCreated: false };

    const client = stripe();
    const refunds: Array<{ id: string; amountPence: number; status: string; failureReason?: string; dashboardUrl: string }> = [];
    for (const part of failedParts) {
      const allocation = job.allocations?.find((row: any) => row.paymentIntentId === part.paymentIntentId);
      if (!allocation || allocation.amountPence !== part.amountPence || !part.stripeRefundId)
        throw Error("The failed Stripe refund allocation needs manual reconciliation.");

      const refund = await client.refunds.retrieve(part.stripeRefundId);
      const paymentIntentId = typeof refund.payment_intent === "string"
        ? refund.payment_intent
        : refund.payment_intent?.id;
      if (
        refund.id !== part.stripeRefundId ||
        paymentIntentId !== part.paymentIntentId ||
        refund.amount !== allocation.amountPence ||
        refund.currency !== "gbp" ||
        refund.metadata?.rentalRefundId !== String(job._id) ||
        refund.metadata?.rentalPaymentIntent !== part.paymentIntentId ||
        refund.metadata?.bookingId !== String(swap.bookingId) ||
        (part.attemptKey ? refund.metadata?.rentalRefundAttempt !== part.attemptKey : !!refund.metadata?.rentalRefundAttempt)
      ) throw Error("The Stripe refund receipt does not match this rental. No settlement was changed.");

      const status = refund.status === "succeeded"
        ? "succeeded"
        : refund.status === "pending"
          ? "pending"
          : refund.status === "failed" || refund.status === "canceled"
            ? "failed"
            : null;
      if (!status) throw Error("Stripe returned an unknown refund status. No settlement was changed.");

      let receipt = job.refundReceipts?.find((row: any) => row.paymentIntentId === part.paymentIntentId && row.attemptKey === part.attemptKey);
      if (!receipt && !part.attemptKey) {
        receipt = { paymentIntentId: part.paymentIntentId, amountPence: allocation.amountPence, attemptedAt: job.createdAt, status: "unknown" };
      }
      if (!receipt) throw Error("The failed refund attempt has no matching recovery receipt.");
      await ctx.runMutation(internal.rentalOperations.recordRefundReceipt, {
        id: job._id,
        receipt: { ...receipt, stripeRefundId: refund.id, status },
      });

      await ctx.runMutation(internal.rentalOperations.recordRefundPart, {
        id: job._id,
        paymentIntentId: part.paymentIntentId,
        stripeRefundId: refund.id,
        status,
        attemptKey: part.attemptKey,
      });
      refunds.push({
        id: refund.id,
        amountPence: refund.amount,
        status,
        failureReason: status === "failed" ? refund.failure_reason ?? undefined : undefined,
        dashboardUrl: `https://dashboard.stripe.com/refunds/${encodeURIComponent(refund.id)}`,
      });
    }

    const refreshed = await ctx.runQuery(internal.rentalOperations.refundJob, { id: job._id });
    return {
      status: refreshed?.status ?? "unknown",
      refunds,
      readyToResume: refreshed?.status === "succeeded",
      newRefundCreated: false,
    };
  },
});

export const resolveRefundAmbiguity=action({args:{token:v.string(),id:v.id("rental_item_swaps"),reason:v.string(),confirmed:v.boolean()},handler:async(ctx,args):Promise<any>=>{
  await ctx.runMutation(internal.adminAuth.assertAdminInternal,{token:args.token,fn:"rentalSwapPayments.resolveRefundAmbiguity"});
  const reason=args.reason.trim();if(!args.confirmed||reason.length<5||reason.length>400)throw Error("Confirm the receipt resolution and add a reason between 5 and 400 characters.");
  const context:any=await ctx.runQuery(internal.rentalSwapState.context,{id:args.id}),swap=context?.swap;
  if(!swap||swap.status!=="review"||!swap.refundJobId||swap.quote.deltaPence>=0)throw Error("This equipment change has no unresolved Stripe refund conflict.");
  const job:any=await ctx.runQuery(internal.rentalOperations.refundJob,{id:swap.refundJobId});
  assertSwapRefundIdentity(swap,job);
  if(!job.refundAmbiguity)throw Error("The conflicting refund receipts are no longer available.");
  const ambiguity=await inspectAmbiguousRefundAttempts(ctx,stripe(),swap,job);
  if(!ambiguity.canResolve)throw Error(ambiguity.multipleSucceeded?"More than one Stripe refund succeeded. Keep the equipment change locked and resolve the excess refund separately.":"Stripe has not confirmed one successful refund with every other attempt failed. Keep the equipment change locked and sync again later.");
  const result:any=await ctx.runMutation(internal.rentalOperations.resolveSwapRefundAmbiguity,{id:job._id,paymentIntentId:ambiguity.paymentIntentId,attempts:ambiguity.attempts.filter((row:any)=>row.stripeRefundId).map((row:any)=>({stripeRefundId:row.stripeRefundId,status:row.status,...(row.attemptKey?{attemptKey:row.attemptKey}:{})})),reason});
  if(result.status==="succeeded")return finishRefund(ctx,swap);
  return {status:"reconciled",refundStatus:result.status,successfulRefundId:result.successfulRefundId};
}});

export const retryFailedRefund = action({
  args: {
    token: v.string(),
    id: v.id("rental_item_swaps"),
    requestId: v.string(),
    reason: v.string(),
    confirmed: v.boolean(),
  },
  handler: async (ctx, args): Promise<any> => {
    await ctx.runMutation(internal.adminAuth.assertAdminInternal, {
      token: args.token,
      fn: "rentalSwapPayments.retryFailedRefund",
    });
    const reason = args.reason.trim();
    if (!args.confirmed || !/^[a-zA-Z0-9-]{16,80}$/.test(args.requestId) || reason.length < 5 || reason.length > 400)
      throw Error("Confirm the failed refund retry and provide a reason between 5 and 400 characters.");

    const context: any = await ctx.runQuery(internal.rentalSwapState.context, { id: args.id });
    const swap = context?.swap;
    if (!swap?.refundJobId || swap.quote.deltaPence >= 0)
      throw Error("This rental has no equipment-change refund to retry.");
    const job: any = await ctx.runQuery(internal.rentalOperations.refundJob, { id: swap.refundJobId });
    assertSwapRefundIdentity(swap,job);

    const previous = job.retryHistory?.find((row: any) => row.requestId === args.requestId);
    if (previous) {
      if (previous.reason !== reason) throw Error("The original refund retry request cannot be changed.");
      if (job.status === "failed") return { status: "needs_review", replayed: true, newRefundCreated: false };
      if (job.status === "succeeded" && swap.status === "applied") return { status: "applied", replayed: true, newRefundCreated: false };
      if (["prepared", "pending", "succeeded"].includes(job.status) && ["refund_pending", "review"].includes(swap.status))
        return finishRefund(ctx, swap);
      throw Error("The original refund retry is no longer resumable.");
    }
    if (swap.status !== "review" || job.status !== "failed")
      throw Error("Sync Stripe first; only a currently failed refund can be retried.");

    const failedParts = (job.parts ?? []).filter((part: any) => part.status === "failed")
      .sort((a: any, b: any) => a.paymentIntentId.localeCompare(b.paymentIntentId));
    if (!failedParts.length || (job.parts ?? []).some((part: any) => part.status === "pending"))
      throw Error("All unresolved refund parts must be checked before retrying.");

    const client = stripe();
    const returnedBalances = new Map<string,{id:string;verifiedAt:number}>();
    for (const part of failedParts) {
      const allocation = job.allocations?.find((row: any) => row.paymentIntentId === part.paymentIntentId);
      if (!allocation || allocation.amountPence !== part.amountPence || !part.stripeRefundId)
        throw Error("The failed refund allocation needs review.");
      const refund = await client.refunds.retrieve(part.stripeRefundId);
      const paymentIntentId = typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id;
      if (
        refund.id !== part.stripeRefundId || paymentIntentId !== part.paymentIntentId ||
        refund.amount !== allocation.amountPence || refund.currency !== "gbp" ||
        refund.metadata?.rentalRefundId !== String(job._id) ||
        refund.metadata?.rentalPaymentIntent !== part.paymentIntentId ||
        refund.metadata?.bookingId !== String(swap.bookingId) ||
        (part.attemptKey ? refund.metadata?.rentalRefundAttempt !== part.attemptKey : !!refund.metadata?.rentalRefundAttempt) ||
        !["failed", "canceled"].includes(refund.status ?? "")
      ) throw Error("Stripe no longer confirms this exact refund as failed. Sync its current status before retrying.");
      returnedBalances.set(part.paymentIntentId, await returnedRefundBalance(client, refund));
    }

    const started: any = await ctx.runMutation(internal.rentalSwapState.beginRefundRetry, {
      id: swap._id,
      token: args.token,
      providerBookingId: swap.bookingId,
      providerAccountId: swap.accountId,
      providerRefundJobId: job._id,
      requestId: args.requestId,
      reason,
      failedParts: failedParts.map((part: any) => ({ paymentIntentId: part.paymentIntentId, stripeRefundId: part.stripeRefundId, failureBalanceTransactionId: returnedBalances.get(part.paymentIntentId)?.id, failureBalanceVerifiedAt: returnedBalances.get(part.paymentIntentId)?.verifiedAt })),
    });
    return finishRefund(ctx, started.swap);
  },
});

function swapDescription(swap:any) {
  const changes=swap.changes?.length?swap.changes:[{oldLine:swap.oldLine,newLine:swap.newLine}];
  return changes.map((change:any)=>change.action==="remove"||!change.newLine
    ? `${change.oldLine.qty} × ${change.oldLine.title} → removed`
    : `${change.oldLine.qty} × ${change.oldLine.title} → ${change.newLine.qty} × ${change.newLine.title}`
  ).join("; ").slice(0,500);
}

async function ensureStock(ctx:any,id:any,authorize=true,allowConverted=false) {
  const stockConflict = () => Object.assign(new Error("The equipment is no longer available for these dates."), { code: "SHARED_STOCK_CAPACITY_CONFLICT" });
  let stockRisk=false;
  const claim=await ctx.runMutation(internal.swapStockOperations.prepareSwapClaim,{swapId:id});
  const acquired=await ctx.runAction(internal.swapStockOperations.recover,{id:claim});
  if(acquired.status==="capacity_conflict")throw stockConflict();
  if(acquired.status!=="confirmed")throw Error("Equipment availability is being reconciled; no new payment has been started.");
  const execution=await ctx.runMutation(internal.swapStockOperations.prepare,{swapId:id,operation:"beginExecution"});
  const begun=await ctx.runAction(internal.swapStockOperations.recover,{id:execution});
  if(begun.status==="capacity_conflict")throw stockConflict();
  if(begun.status!=="confirmed")throw Error("Equipment availability is being reconciled; no new payment has been started.");
  const evidence=await ctx.runQuery(internal.swapStockOperations.read,{id:execution});
  if(!evidence||evidence.state!=="confirmed"||evidence.request?.operation!=="beginExecution")throw Error("Equipment stock execution needs review.");
  const current=await ctx.runAction(internal.sharedStockBridge.send,{request:{operation:"checkExecution",args:evidence.request.args}});
  if(current.status!=="confirmed"){
    if(current.status==="capacity_conflict")throw stockConflict();
    if(!allowConverted)throw Error("Equipment availability changed or needs review before settlement.");
    const receipt=await ctx.runQuery(internal.swapStockOperations.stagedConversionReceipt,{swapId:id});
    const converted=await ctx.runAction(internal.sharedStockBridge.send,{request:{operation:"checkConversion",args:{...evidence.request.args,receipt}}});
    if(converted.status!=="confirmed")throw Error("The staged equipment conversion needs review before refund settlement.");
    if(converted.result.stockRisk){stockRisk=true;try{await ctx.runMutation(internal.rentalSwapState.notifyConvertedStockRisk,{id});}catch{try{await ctx.scheduler.runAfter(0,internal.rentalSwapState.notifyConvertedStockRisk,{id});}catch{console.error("Could not schedule a converted stock-risk notification.");}}}
  }
  if(authorize)return ctx.runMutation(internal.rentalSwapState.authorizeExecution,{id});
  return {stockRisk};
}

async function reserveStock(ctx:any,id:any) {
  const claim=await ctx.runMutation(internal.swapStockOperations.prepareSwapClaim,{swapId:id});
  const acquired=await ctx.runAction(internal.swapStockOperations.recover,{id:claim});
  if(acquired.status==="capacity_conflict")throw Object.assign(new Error("The equipment is no longer available for these dates."),{code:"SHARED_STOCK_CAPACITY_CONFLICT"});
  if(acquired.status!=="confirmed")throw Error("Equipment availability is being reconciled; no new payment link has been started.");
}

async function expiredUnpaidEvidence(client:Stripe, session:Stripe.Checkout.Session, swap:Doc<"rental_item_swaps">) {
  const duePence=cardDuePence(swap);
  if(!session.id||session.id!==swap.sessionId||!matchesSwapSession(session,swap,duePence)||session.status!=="expired"||
    session.payment_status!=="unpaid"||!Number.isSafeInteger(session.expires_at)||session.expires_at<=0)
    throw Error("Stripe has not confirmed that the original equipment payment expired unpaid.");
  const intentId=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
  if(intentId){
    const intent=await client.paymentIntents.retrieve(intentId);
    if(intent.id!==intentId||intent.status!=="canceled"||intent.amount_received!==0||intent.currency!=="gbp"||
      intent.amount!==duePence||!matchesSwapAllocation(intent.metadata,swap,duePence))
      throw Error("The equipment payment outcome is still unresolved.");
  }
  return {sessionId:session.id,status:"expired" as const,paymentStatus:"unpaid" as const,checkedAt:Date.now(),expiresAt:session.expires_at};
}

function matchesSwapAllocation(metadata: Stripe.Metadata | undefined | null, swap: Doc<"rental_item_swaps">, duePence: number) {
  const creditPence=swap.creditAppliedPence??0;
  return metadata?.itemSwapId===String(swap._id)&&
    (metadata.cardDuePence===undefined||metadata.cardDuePence===String(duePence))&&
    (metadata.creditAppliedPence===undefined||metadata.creditAppliedPence===String(creditPence))&&
    (creditPence===0||metadata.cardDuePence===String(duePence)&&metadata.creditAppliedPence===String(creditPence));
}

function matchesSwapSession(session:any,swap:any,duePence:number) {
  return session?.mode==="payment"&&session.currency==="gbp"&&session.amount_total===duePence&&
    matchesSwapAllocation(session.metadata,swap,duePence);
}

function assertOpenSwapSessionUrl(session:any) {
  if(session.status!=="open")return;
  const url=approvedStripeCheckoutUrl(session.url, session.id);
  if(!url)throw Error("The equipment payment link needs provider review.");
}

function payableSwapSessionUrl(session:any):string {
  if(session.status!=="open"||session.payment_status!=="unpaid")throw Error("This equipment payment link has expired or is processing. Ask the team to check the existing request.");
  assertOpenSwapSessionUrl(session);
  return session.url;
}

async function findUniqueSwapSession(client:Stripe,swap:any,duePence:number):Promise<Stripe.Checkout.Session|undefined> {
  if(!Number.isFinite(swap.acceptedAt))throw Error("The equipment payment acceptance needs review.");
  let scanned=0,recovered:Stripe.Checkout.Session|undefined;
  for await(const found of client.checkout.sessions.list({created:{gte:Math.floor(swap.acceptedAt/1000)-5},limit:100})) {
    if(++scanned>100)throw Error("The original equipment payment needs receipt review.");
    if(found.metadata?.itemSwapId===String(swap._id)) {
      if(!matchesSwapSession(found,swap,duePence))throw Error("The original equipment payment session needs review.");
      if(recovered)throw Error("Multiple equipment payment sessions need review before settlement.");
      recovered=found;
    }
  }
  return recovered;
}

async function ensureSession(ctx:any, swap:any) {
  const client = stripe();
  const duePence=cardDuePence(swap);
  if(duePence<=0)throw Error("No card payment is due for this equipment change.");
  if (swap.sessionId) {
    const session=await client.checkout.sessions.retrieve(swap.sessionId);
    if(!session||session.id!==swap.sessionId||!matchesSwapSession(session,swap,duePence))throw Error("The original equipment payment session needs review.");
    assertOpenSwapSessionUrl(session);
    if(session.status==="open")await reserveStock(ctx,swap._id);
    return session;
  }
  if (swap.expiresAt <= Date.now()) {
    const recovered=await findUniqueSwapSession(client,swap,duePence);
    if(recovered){
      assertOpenSwapSessionUrl(recovered);
      if(recovered.status!=="complete"||recovered.payment_status!=="paid")await ctx.runMutation(internal.rentalSwapState.bindSession,{id:swap._id,sessionId:recovered.id,url:recovered.url??""});
      if(recovered.status==="open")await reserveStock(ctx,swap._id);
      return recovered;
    }
    throw Error("The original equipment payment session needs review before releasing stock.");
  }
  await reserveStock(ctx,swap._id);
  if (process.env.RENTAL_CHECKOUT_ENABLED !== "true" && !/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? "")) throw Error("Rental payments are not enabled.");
  const origin = new URL(process.env.APP_URL ?? "https://dbcinemarentals.com").origin;
  await ctx.runMutation(internal.rentalSwapState.markSessionCreationStarted,{id:swap._id});
  const session = await client.checkout.sessions.create({mode:"payment",adaptive_pricing:{enabled:false},customer_email:swap.acceptedEmail,expires_at:Math.floor(swap.expiresAt/1000),line_items:[{quantity:1,price_data:{currency:"gbp",unit_amount:duePence,product_data:{name:"DB Cinema · equipment change",description:swapDescription(swap)}}}],success_url:`${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,cancel_url:`${origin}/account?rental=${swap.bookingId}#chat`,metadata:{itemSwapId:swap._id,cardDuePence:String(duePence),creditAppliedPence:String(swap.creditAppliedPence??0)},payment_intent_data:{metadata:{itemSwapId:swap._id,cardDuePence:String(duePence),creditAppliedPence:String(swap.creditAppliedPence??0)}}},{idempotencyKey:`dbc-rental-swap-${swap._id}`});
  if(session.status==="complete"&&session.payment_status==="paid"&&matchesSwapSession(session,swap,duePence))return session;
  const url=approvedStripeCheckoutUrl(session.url, session.id);
  if(session.mode!=="payment"||session.status!=="open"||session.payment_status!=="unpaid"||!matchesSwapSession(session,swap,duePence)||session.metadata?.cardDuePence!==String(duePence)||session.metadata?.creditAppliedPence!==String(swap.creditAppliedPence??0)||!url)throw Error("The equipment payment needs provider review before a link can be sent.");
  await ctx.runMutation(internal.rentalSwapState.bindSession,{id:swap._id,sessionId:session.id,url:session.url});return session;
}

async function finishPayment(ctx:any, session:Stripe.Checkout.Session):Promise<any> {
  const id=session.metadata?.itemSwapId;if(!id)throw Error("Equipment payment metadata is missing.");
  const context:any=await ctx.runQuery(internal.rentalSwapState.context,{id});if(!context)throw Error("Equipment proposal is missing.");let swap=context.swap;
  if(session.status!=="complete"||session.payment_status!=="paid")return {bookingId:swap.bookingId,paid:false};
  const duePence=cardDuePence(swap);
  if(duePence<=0||swap.sessionId&&session.id!==swap.sessionId||!matchesSwapSession(session,swap,duePence))throw Error("Equipment payment receipt does not match the accepted quote.");
  const paymentId=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;if(!paymentId)throw Error("Equipment payment is missing.");
  const payment=await stripe().paymentIntents.retrieve(paymentId);
  if(!payment||payment.id!==paymentId||payment.status!=="succeeded"||payment.currency!=="gbp"||payment.amount_received!==session.amount_total||!matchesSwapAllocation(payment.metadata,swap,duePence))throw Error("Stripe has not confirmed the equipment payment.");
  if(!swap.sessionId){
    const recovered=await findUniqueSwapSession(stripe(),swap,duePence);
    if(!recovered||recovered.id!==session.id)throw Error("The equipment payment session needs receipt review before settlement.");
  }
  if(!swap.sessionId||swap.paymentIntentId!==paymentId){await ctx.runMutation(internal.rentalSwapState.bindSession,{id,sessionId:session.id,url:session.url??"",paymentIntentId:paymentId});swap={...swap,sessionId:session.id,paymentIntentId:paymentId};}
  if(swap.status==="applied")return ctx.runMutation(internal.rentalSwapState.apply,{id,sessionId:session.id,paymentIntentId:paymentId,amountPence:payment.amount_received});
  if(swap.status==="refunded"&&swap.paymentIntentId===paymentId)return {refunded:true};
  if(swap.compensationStartedAt)return compensate(ctx,id);
  try{await ensureStock(ctx,id,false);}catch(error){
    const authorityOffline=!swapAuthorityAvailable();
    if((error as any)?.code==="SHARED_STOCK_CAPACITY_CONFLICT"||authorityOffline){
      const reason=(error as any)?.code==="SHARED_STOCK_CAPACITY_CONFLICT"
        ? "The confirmed stock check found that the requested equipment is no longer available for these dates."
        : "Shared stock authority became unavailable after the accepted payment link was issued.";
      const decision:any=await ctx.runMutation(internal.rentalSwapState.beginCompensation,{id,sessionId:session.id,paymentIntentId:paymentId,amountPence:payment.amount_received,reason});
      if(decision.applied||decision.refunded)return decision;
      return compensate(ctx,id);
    }
    return ctx.runMutation(internal.rentalSwapState.recordPaidStockReview,{id,sessionId:session.id,paymentIntentId:paymentId,amountPence:payment.amount_received});
  }
  try{return await ctx.runMutation(internal.rentalSwapState.apply,{id,sessionId:session.id,paymentIntentId:paymentId,amountPence:payment.amount_received});}
  catch(error){const decision:any=await ctx.runMutation(internal.rentalSwapState.beginCompensation,{id,sessionId:session.id,paymentIntentId:paymentId,amountPence:payment.amount_received,reason:error instanceof Error?error.message:"Equipment application failed"});if(decision.applied||decision.refunded)return decision;return compensate(ctx,id);}
}

/** Reconcile an asynchronous Checkout failure against fresh Stripe state.
 * An event alone is not proof that the PaymentIntent can no longer settle.
 * Only a complete, unpaid session plus a canceled, zero-received PaymentIntent
 * lets the state machine close the change and start releasing its stock claim. */
async function checkAsyncPaymentFailure(ctx:any,id:any):Promise<any> {
  const context:any=await ctx.runQuery(internal.rentalSwapState.context,{id});
  const swap=context?.swap;
  if(!swap||swap.status!=="review"||!swap.asyncPaymentFailureAt||swap.asyncPaymentFailureResolvedAt)return {ignored:true};
  const snapshot={id:swap._id,expectedStatus:swap.status,expectedDue:swap.reconcileAfter};
  try {
    const expectedAmount=cardDuePence(swap);
    if(!swap.sessionId||expectedAmount<=0||swap.paymentIntentId||swap.refundJobId)throw Error("The stored equipment payment is not safe to close.");
    const client=stripe();
    const matchesSession=(session:any)=>session?.id===swap.sessionId&&matchesSwapSession(session,swap,expectedAmount);
    let session:any=await client.checkout.sessions.retrieve(swap.sessionId);
    if(!matchesSession(session))throw Error("The stored Checkout Session does not match this equipment change.");
    if(session.status==="complete"&&session.payment_status==="paid")return await finishPayment(ctx,session);
    if(session.status!=="complete"||session.payment_status!=="unpaid")throw Error("Stripe has not confirmed the final unpaid Checkout Session state.");
    const paymentIntentId=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
    if(!paymentIntentId)throw Error("The unpaid Checkout Session has no PaymentIntent to reconcile.");
    let payment:any=await client.paymentIntents.retrieve(paymentIntentId);
    const matchesIntent=(intent:any)=>intent?.id===paymentIntentId&&intent.amount===expectedAmount&&intent.currency==="gbp"&&intent.amount_received===0&&matchesSwapAllocation(intent.metadata,swap,expectedAmount);
    if(!matchesIntent(payment))throw Error("The PaymentIntent does not prove a zero-value final failure for this equipment change.");
    if(payment.status==="succeeded")throw Error("Stripe reports a completed PaymentIntent while Checkout reports unpaid.");
    if(payment.status!=="canceled"){
      // A processing intent can still settle. Leave it locked and retry rather
      // than canceling it or declaring an unpaid result from the event alone.
      if(!["requires_payment_method","requires_confirmation","requires_action","requires_capture"].includes(payment.status))
        throw Error("The PaymentIntent is still processing or has an unknown status.");
      try { await client.paymentIntents.cancel(paymentIntentId); }
      catch { /* A lost cancel response is resolved by the fresh retrieval below. */ }
      payment=await client.paymentIntents.retrieve(paymentIntentId);
      if(!matchesIntent(payment)||payment.status!=="canceled")throw Error("Stripe has not confirmed that the unpaid PaymentIntent was canceled.");
    }
    // Re-read both objects after cancellation; do not rely on the webhook
    // payload or a stale pre-cancel response as terminal evidence.
    payment=await client.paymentIntents.retrieve(paymentIntentId);
    session=await client.checkout.sessions.retrieve(swap.sessionId);
    const sessionPaymentId=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
    if(!matchesSession(session)||session.status!=="complete"||session.payment_status!=="unpaid"||sessionPaymentId!==paymentIntentId||!matchesIntent(payment)||payment.status!=="canceled")
      throw Error("Stripe has not confirmed matching final unpaid Checkout and PaymentIntent states.");
    const evidence={sessionId:session.id,sessionStatus:"complete" as const,paymentStatus:"unpaid" as const,paymentIntentId,paymentIntentStatus:"canceled" as const,amountPence:expectedAmount,amountReceivedPence:0 as const,currency:"gbp" as const,checkedAt:Date.now()};
    return await ctx.runMutation(internal.rentalSwapState.finalizeAsyncPaymentFailure,{id:swap._id,evidence});
  } catch(error) {
    const message=error instanceof Error?error.message:"Stripe has not confirmed the final equipment-payment result.";
    if(typeof snapshot.expectedDue==="number")
      await ctx.runMutation(internal.rentalSwapState.reconcileResult,{...snapshot,error:message});
    return {status:"review",error:message};
  }
}

export const reconcileAsyncPaymentFailure=internalAction({args:{id:v.id("rental_item_swaps")},handler:async(ctx,{id}):Promise<any>=>checkAsyncPaymentFailure(ctx,id)});

async function compensate(ctx:any,id:any):Promise<any> {
  const context:any=await ctx.runQuery(internal.rentalSwapState.context,{id});const swap=context?.swap;
  if(!swap||!swap.compensationStartedAt||!swap.paymentIntentId)throw Error("The compensation decision is unavailable.");
  if(swap.status==="refunded")return {refunded:true};
  const initial:RefundReceipt=swap.compensationReceipt??{paymentIntentId:swap.paymentIntentId,amountPence:cardDuePence(swap),attemptedAt:swap.compensationStartedAt,status:"unknown"};
  const persist=async(receipt:RefundReceipt)=>ctx.runMutation(internal.rentalSwapState.recordCompensation,{id,receipt});await persist(initial);
  const receipt=await recoverApprovedRefund(stripe(),initial,{currency:"GBP",now:Date.now(),maxRefunds:100,persist,idempotencyKey:`dbc-swap-compensation-${id}`,metadata:{itemSwapCompensation:id},});await persist(receipt);
  if(receipt.status==="awaiting_approval"){await ctx.runMutation(internal.rentalSwapState.notifyApproval,{id});return {status:"awaiting_review"};}
  if(receipt.status==="failed")throw Error("The equipment payment refund failed and needs review.");
  if(receipt.status!=="succeeded")return {status:"pending"};
  return ctx.runMutation(internal.rentalSwapState.finishCompensation,{id});
}

async function finishRefund(ctx:any, swap:any) {
  const alreadyStaged=!!swap.stockAppliedAt;
  let refundJobId:any;
  let stock:any,readOnly=false;
  try{stock=await ensureStock(ctx,swap._id,!alreadyStaged,alreadyStaged);}
  catch(error){if(!alreadyStaged)throw error;readOnly=true;try{await ctx.runMutation(internal.rentalSwapState.notifyConvertedStockRisk,{id:swap._id});}catch{try{await ctx.scheduler.runAfter(0,internal.rentalSwapState.notifyConvertedStockRisk,{id:swap._id});}catch{console.error("Could not schedule a converted stock-risk notification.");}}}
  if(!alreadyStaged)swap=stock;
  let stockRisk=readOnly||alreadyStaged&&stock?.stockRisk===true;
  let ambiguityReview:()=>Promise<any>;
  const finish=async()=>{
    try{
      if(ambiguityReview&&await ambiguityReview())return {status:"needs_review"};
      if(!alreadyStaged)return await ctx.runMutation(internal.rentalSwapState.apply,{id:swap._id});
      try{const latest=await ensureStock(ctx,swap._id,false,true);stockRisk=stockRisk||latest?.stockRisk===true;}
      catch{stockRisk=true;try{await ctx.runMutation(internal.rentalSwapState.notifyConvertedStockRisk,{id:swap._id});}catch{try{await ctx.scheduler.runAfter(0,internal.rentalSwapState.notifyConvertedStockRisk,{id:swap._id});}catch{console.error("Could not schedule a converted stock-risk notification.");}}}
      if(stockRisk)throw Error("The refunded equipment change is waiting for a clear stock check.");
      return await ctx.runMutation(internal.rentalSwapState.apply,{id:swap._id,...(stockRisk?{stockRisk:true}:{})});
    }catch(error){
      if(swap.quote.deltaPence<0&&refundJobId)return ctx.runMutation(internal.rentalSwapState.recordRefundedChangeReview,{id:swap._id});
      throw error;
    }
  };
  const client=stripe(), job:any=await ctx.runMutation(internal.rentalSwapState.prepareRefund,{id:swap._id});
  refundJobId=job._id;
  ambiguityReview=async()=>{
    const latest:any=await ctx.runQuery(internal.rentalOperations.refundJob,{id:job._id});
    if(!latest?.refundAmbiguity)return null;
    await ctx.runMutation(internal.rentalSwapState.markRefundAmbiguityReview,{id:swap._id,refundJobId:job._id});
    return true;
  };
  if(await ambiguityReview())return {status:"needs_review"};
  if(job.status==="succeeded")return finish();
  if(job.status==="failed")throw Error("The equipment refund failed and needs review.");
  let allocations=job.allocations;
  if(!allocations){
    if(readOnly)return {status:"pending"};
    const sources:any[]=await ctx.runQuery(internal.rentalOperations.paymentSources,{bookingId:swap.bookingId});
    const balances=await Promise.all(sources.map(async(source:any)=>{const payment=await client.paymentIntents.retrieve(source.paymentIntentId);if(!payment||payment.id!==source.paymentIntentId||payment.status!=="succeeded"||payment.currency!=="gbp"||payment.metadata?.bookingId&&payment.metadata.bookingId!==String(swap.bookingId))throw Error("The original rental payment needs review.");return {...source,availablePence:await remainingRentalPayment(client,payment,source.maxPaidPence)};}));
    allocations=await ctx.runMutation(internal.rentalOperations.bindRefundAllocations,{id:job._id,allocations:rentalRefundPlan(balances,job.amountPence)});
  }
  let pending=false;
  for(const allocation of allocations){
    if(await ambiguityReview())return {status:"needs_review"};
    const original:RefundReceipt|undefined=job.refundReceipts?.filter((row:RefundReceipt)=>row.paymentIntentId===allocation.paymentIntentId).sort((a:RefundReceipt,b:RefundReceipt)=>b.attemptedAt-a.attemptedAt)[0];
    if(readOnly&&!original){pending=true;continue;}
    const initial:RefundReceipt=original??{paymentIntentId:allocation.paymentIntentId,amountPence:allocation.amountPence,attemptedAt:job.createdAt,status:"unknown"};
    const persist=async(receipt:RefundReceipt)=>ctx.runMutation(internal.rentalOperations.recordRefundReceipt,{id:job._id,receipt});await persist(initial);
    const receipt=await recoverApprovedRefund(client,initial,{currency:"GBP",now:Date.now(),maxRefunds:100,persist,readOnly,beforeCreate:async()=>{if(await ambiguityReview())throw new RefundReviewRequired("An earlier Stripe refund succeeded during reconciliation. No new refund was created.");},idempotencyKey:`dbc-swap-refund-${job._id}-${allocation.paymentIntentId}${initial.attemptKey?`-${initial.attemptKey}`:""}`,metadata:{rentalRefundId:String(job._id),rentalPaymentIntent:allocation.paymentIntentId,bookingId:String(swap.bookingId),...(initial.attemptKey?{rentalRefundAttempt:initial.attemptKey}:{})}});await persist(receipt);
    if(receipt.status==="awaiting_approval"){await ctx.runMutation(internal.rentalSwapState.notifyApproval,{id:swap._id});if(readOnly){pending=true;continue;}return {status:"awaiting_review"};}
    if(readOnly&&receipt.status==="unknown"){pending=true;continue;}
    if(!receipt.stripeRefundId)throw Error("The equipment refund receipt needs review.");
    const status=receipt.status==="succeeded"?"succeeded":receipt.status==="failed"?"failed":"pending";
    await ctx.runMutation(internal.rentalOperations.recordRefundPart,{id:job._id,paymentIntentId:allocation.paymentIntentId,stripeRefundId:receipt.stripeRefundId,status,attemptKey:receipt.attemptKey});
    if(await ambiguityReview())return {status:"needs_review"};
    if(status==="failed"){
      await ctx.runMutation(internal.rentalSwapState.markRefundFailureReview,{id:swap._id,refundJobId:job._id,paymentIntentId:allocation.paymentIntentId,stripeRefundId:receipt.stripeRefundId});
      return {status:"needs_review"};
    }
    if(status!=="succeeded"){if(readOnly&&status==="pending"){pending=true;continue;}return {status};}
  }
  if(pending)return {status:"pending"};
  return finish();
}

export const accept=action({args:{token:v.string(),id:v.id("rental_item_swaps"),expectedDeltaPence:v.number(),confirmed:v.boolean(),useAccountCredit:v.optional(v.boolean())},handler:async(ctx,args):Promise<any>=>{
  if (!args.confirmed) throw Error("Please acknowledge the equipment change and amount before accepting.");
  const swap:any=await ctx.runMutation(internal.rentalSwapState.accept,args);
  if(swap.status==="applied")return {applied:true};
  if(swap.quote.deltaPence===0||swap.quote.deltaPence>0&&cardDuePence(swap)===0){await ensureStock(ctx,swap._id);return ctx.runMutation(internal.rentalSwapState.apply,{id:swap._id,...(swap.quote.deltaPence>0?{amountPence:0}:{})});}
  if(swap.quote.deltaPence<0)return finishRefund(ctx,swap);
  const session:any=await ensureSession(ctx,swap);if(session.status==="complete")return finishPayment(ctx,session);const url=payableSwapSessionUrl(session);if(!await ctx.runQuery((internal as any).diditShadow.bookingSourceAllowed,{bookingId:swap.bookingId}))throw Error("Verification is being checked; the original payment remains locked.");return {url};
}});
export const finalize=internalAction({args:{sessionId:v.string()},handler:async(ctx,{sessionId}):Promise<any>=>{
  const client=stripe();
  const session=await client.checkout.sessions.retrieve(sessionId);
  if(session.id!==sessionId)throw Error("The equipment payment is not linked to this rental.");
  if(session.status==="expired"&&session.payment_status==="unpaid"){
    const id=session.metadata?.itemSwapId;
    if(!id)throw Error("The equipment payment is not linked to this rental.");
    const context=await ctx.runQuery(internal.rentalSwapState.context,{id:id as any});
    const swap=context?.swap;
    if(!swap||swap.sessionId!==sessionId||!matchesSwapSession(session,swap,cardDuePence(swap)))
      throw Error("The original equipment payment receipt needs review.");
    const evidence = await expiredUnpaidEvidence(client,session,swap);
    await ctx.runMutation(internal.rentalSwapState.close,{id:swap._id,status:swap.status==="withdrawn"?"withdrawn":"expired",expiredSessionEvidence:evidence});
    return {bookingId:String(swap.bookingId),paid:false,expired:true};
  }
  const result:any=await finishPayment(ctx,session);
  const context:any=await ctx.runQuery(internal.rentalSwapState.context,{id:session.metadata?.itemSwapId as any});
  if(!context||context.swap.sessionId&&context.swap.sessionId!==session.id)throw Error("The equipment payment is not linked to this rental.");
  return {...result,bookingId:String(context.swap.bookingId),paid:session.status==="complete"&&session.payment_status==="paid",swapStatus:result.applied&&context.booking?.activeItemSwapId!==context.swap._id?"applied":result.refunded?"refunded":"pending"};
}});
export const refundPaidReview=action({args:{token:v.string(),id:v.id("rental_item_swaps"),confirmed:v.boolean(),reason:v.string()},handler:async(ctx,args):Promise<any>=>{
  await ctx.runMutation(internal.adminAuth.assertAdminInternal,{token:args.token,fn:"rentalSwapPayments.refundPaidReview"});
  const reason=args.reason.trim();if(!args.confirmed||reason.length<5||reason.length>400)throw Error("Confirm the refund and provide a reason between 5 and 400 characters.");
  const context:any=await ctx.runQuery(internal.rentalSwapState.context,{id:args.id});const swap=context?.swap;
  if(!swap||!swap.paymentIntentId||!swap.sessionId||cardDuePence(swap)<=0)throw Error("A recorded paid equipment change is required.");
  if(swap.status==="refunded")return {refunded:true,already:true};
  const client=stripe(),session=await client.checkout.sessions.retrieve(swap.sessionId),paymentId=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
  if(session.id!==swap.sessionId||session.status!=="complete"||session.payment_status!=="paid"||!matchesSwapSession(session,swap,cardDuePence(swap))||!paymentId||paymentId!==swap.paymentIntentId)throw Error("The original equipment checkout needs review before refunding.");
  const payment=await client.paymentIntents.retrieve(paymentId);
  if(payment.id!==swap.paymentIntentId||payment.status!=="succeeded"||payment.currency!=="gbp"||payment.amount_received!==cardDuePence(swap)||payment.metadata?.itemSwapId!==String(swap._id))throw Error("The original equipment payment needs review before refunding.");
  const decision:any=await ctx.runMutation(internal.rentalSwapState.beginReviewedCompensation,{id:args.id,sessionId:session.id,paymentIntentId:payment.id,amountPence:payment.amount_received,reason});
  if(decision.refunded)return decision;
  return compensate(ctx,args.id);
}});
export const resumeReview=action({args:{token:v.string(),id:v.id("rental_item_swaps"),confirmed:v.boolean()},handler:async(ctx,args):Promise<any>=>{await ctx.runMutation(internal.adminAuth.assertAdminInternal,{token:args.token,fn:"rentalSwapPayments.resumeReview"});if(!args.confirmed)throw Error("Confirm resuming the original equipment settlement first.");const swap:any=await ctx.runMutation(internal.rentalSwapState.resumeReview,{id:args.id});if(swap.status==="awaiting_acceptance")return {status:"awaiting_acceptance"};if(swap.asyncPaymentFailureAt)return checkAsyncPaymentFailure(ctx,swap._id);if(swap.compensationStartedAt)return compensate(ctx,swap._id);if(swap.quote.deltaPence<0)return finishRefund(ctx,swap);if(swap.quote.deltaPence===0||swap.quote.deltaPence>0&&cardDuePence(swap)===0){await ensureStock(ctx,swap._id);return ctx.runMutation(internal.rentalSwapState.apply,{id:swap._id,...(swap.quote.deltaPence>0?{amountPence:0}:{})});}const session:any=await ensureSession(ctx,swap);if(session.status==="complete")return finishPayment(ctx,session);const url=payableSwapSessionUrl(session);if(!await ctx.runQuery((internal as any).diditShadow.bookingSourceAllowed,{bookingId:swap.bookingId}))throw Error("Verification is being checked; the original payment remains locked.");return {url};}});
export const checkRefundApproval=action({args:{token:v.string(),id:v.id("rental_item_swaps")},handler:async(ctx,args):Promise<any>=>{
  await ctx.runMutation(internal.adminAuth.assertAdminInternal,{token:args.token,fn:"rentalSwapPayments.checkRefundApproval"});
  const context:any=await ctx.runQuery(internal.rentalSwapState.context,{id:args.id}),swap=context?.swap;
  if(!swap)throw Error("Equipment proposal is missing.");
  if(swap.status==="refund_pending"&&swap.quote.deltaPence<0&&swap.acceptedAt&&swap.refundJobId){
    const job:any=await ctx.runQuery(internal.rentalOperations.refundJob,{id:swap.refundJobId});
    assertSwapRefundIdentity(swap,job);
    const pendingApproval=job.refundReceipts?.some((receipt:RefundReceipt)=>receipt.status==="awaiting_approval"&&!!receipt.approvalRequestId);
    if(!pendingApproval)throw Error("This equipment refund has no pending Stripe approval to check.");
    return finishRefund(ctx,swap);
  }
  if(swap.status==="refund_compensating"&&swap.compensationStartedAt&&swap.compensationReceipt?.status==="awaiting_approval"&&swap.compensationReceipt.approvalRequestId)
    return compensate(ctx,swap._id);
  throw Error("This equipment change is not awaiting a Stripe refund approval.");
}});
export const withdraw=action({
  args:{token:v.string(),id:v.id("rental_item_swaps"),expectedAccountId:v.optional(v.id("accounts")),bookingId:v.optional(v.id("bookings"))},
  handler:async(ctx,args):Promise<any>=>{
    await ctx.runMutation(internal.adminAuth.assertAdminInternal,{token:args.token,fn:"rentalSwapPayments.withdraw"});
    const context=await ctx.runQuery(internal.rentalSwapState.context,{id:args.id});
    if(!context)throw Error("Equipment proposal missing.");
    const swap=context.swap;
    if(args.expectedAccountId||args.bookingId){
      if(!args.expectedAccountId||!args.bookingId||swap.accountId!==args.expectedAccountId||
        swap.bookingId!==args.bookingId||context.booking?.activeItemSwapId!==swap._id||
        swap.status!=="awaiting_acceptance"||swap.acceptedAt!=null||swap.expiresAt<=Date.now())
        throw Error("The selected equipment proposal changed.");
      await ctx.runQuery(internal.adminGafferScope.recheck,{token:args.token,accountId:args.expectedAccountId,bookingId:args.bookingId,includeArchive:false});
    }
    if(swap.refundJobId||swap.paymentIntentId)throw Error("The existing equipment settlement needs review before withdrawal.");
    let evidence:Awaited<ReturnType<typeof expiredUnpaidEvidence>>|undefined;
    if(swap.quote.deltaPence>0&&cardDuePence(swap)>0&&swap.acceptedAt){
      if(!swap.sessionId)throw Error("The original equipment payment needs review before withdrawal.");
      const client=stripe();
      let session=await ensureSession(ctx,swap);
      if(session.status==="complete"){
        if(session.payment_status!=="paid")throw Error("The equipment payment is processing; wait for its result.");
        return finishPayment(ctx,session);
      }
      if(session.status==="open")session=await client.checkout.sessions.expire(session.id);
      evidence=await expiredUnpaidEvidence(client,session,swap);
    }
    await ctx.runMutation(internal.rentalSwapState.close,{id:swap._id,status:"withdrawn",expiredSessionEvidence:evidence});
    return {withdrawn:true};
  },
});
export const closeAcceptedWithoutPayment=action({args:{token:v.string(),id:v.id("rental_item_swaps"),confirmed:v.boolean()},handler:async(ctx,args):Promise<any>=>{
  await ctx.runMutation(internal.adminAuth.assertAdminInternal,{token:args.token,fn:"rentalSwapPayments.closeAcceptedWithoutPayment"});
  if(!args.confirmed)throw Error("Confirm closing this accepted change without payment.");
  return await ctx.runMutation(internal.rentalSwapState.closeAcceptedWithoutPayment,{id:args.id});
}});
export const reconcile=internalAction({args:{},handler:async(ctx):Promise<void>=>{
  const rows:any[]=await ctx.runQuery(internal.rentalSwapState.pending,{});
  for(const swap of rows){
    const snapshot={id:swap._id,expectedStatus:swap.status,expectedDue:swap.reconcileAfter};
    try{
      if(swap.status==="review"&&swap.asyncPaymentFailureAt&&swap.reconcileError===ASYNC_PAYMENT_FAILURE_RETRY_ERROR){await checkAsyncPaymentFailure(ctx,swap._id);continue;}
      if(swap.status==="awaiting_acceptance"){
        if(swap.expiresAt<=Date.now())await ctx.runMutation(internal.rentalSwapState.close,{id:swap._id,status:"expired"});
      }else if(swap.compensationStartedAt)await compensate(ctx,swap._id);
      else if(swap.quote.deltaPence<0)await finishRefund(ctx,swap);
      else if(swap.quote.deltaPence===0||swap.quote.deltaPence>0&&cardDuePence(swap)===0){await ensureStock(ctx,swap._id);await ctx.runMutation(internal.rentalSwapState.apply,{id:swap._id,...(swap.quote.deltaPence>0?{amountPence:0}:{})});}
      else {
        const session:any=await ensureSession(ctx,swap);
        if(session.status==="complete")await finishPayment(ctx,session);
        else if(session.status==="expired") {
          const current=await ctx.runQuery(internal.rentalSwapState.context,{id:swap._id});
          if(!current)throw Error("Equipment proposal missing.");
          const evidence=await expiredUnpaidEvidence(stripe(),session,current.swap);
          await ctx.runMutation(internal.rentalSwapState.close,{id:swap._id,status:"expired",expiredSessionEvidence:evidence});
        }
      }
      if(swap.status==="review"){
        const latest:any=await ctx.runQuery(internal.rentalSwapState.context,{id:swap._id});
        if(latest?.swap.status==="review"&&latest.swap.reconcileAfter===snapshot.expectedDue)
          await ctx.runMutation(internal.rentalSwapState.reconcileResult,{...snapshot,error:"The stock confirmation is still pending."});
        else await ctx.runMutation(internal.rentalSwapState.reconcileResult,snapshot);
      }else await ctx.runMutation(internal.rentalSwapState.reconcileResult,snapshot);
    }catch(error){
      await ctx.runMutation(internal.rentalSwapState.reconcileResult,{...snapshot,error:error instanceof Error?error.message:"Equipment settlement needs review"});
    }
  }
}});

/** Finish an already-confirmed downgrade refund as soon as its Stripe webhook
 * settles, rather than waiting for the five-minute recovery sweep. The swap
 * and refund are re-read here so stale or partial webhook work cannot apply it. */
export const reconcileRefundWebhook=internalAction({args:{id:v.id("rental_item_swaps")},handler:async(ctx,{id}):Promise<any>=>{
  const context:any=await ctx.runQuery(internal.rentalSwapState.context,{id});
  const swap=context?.swap;
  if(!swap||swap.status!=="refund_pending"||!swap.refundJobId)return {ignored:true};
  const job:any=await ctx.runQuery(internal.rentalOperations.refundJob,{id:swap.refundJobId});
  if(!job||job.status!=="succeeded"||job.refundAmbiguity)return {ignored:true};
  return finishRefund(ctx,swap);
}});
