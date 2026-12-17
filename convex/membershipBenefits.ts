import { ensureReferralCode } from "./lib/referrals";
import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { api } from "./_generated/api";
import { v } from "convex/values";
import { studioDeliveryAvailable } from "./lib/memberDelivery";
import { monthlyCreditPence, tierByKey, MEMBERSHIP_TERMS_VERSION } from "../shared/membership";
import { membershipSnapshot } from "./lib/membershipSnapshot";
import { firstEligibleRentalConfirmationAt } from "./lib/rentalBenefitAccount";
import { adminSessionMigrationReady, assertAdminScopeSession } from "./adminAccountSessionV2";
import { assertAdmin } from "./adminAuth";
import { legalVersionForPolicy, CURRENT_PRIVACY_NOTICE_VERSION } from "../shared/legalVersioning";
import { membershipCreditDebt } from "./lib/creditLedger";
import { isFoldedDraftCreditReservation } from "./lib/checkoutCredit";
import { assertNormalizedAccountEmailAvailable, findAccountByNormalizedEmail } from "./lib/normalizedAccountEmail";

const intro = v.union(v.literal("trial"), v.literal("credit"), v.literal("none"));

/** Convex serializes these transactions: two tabs cannot open two subscriptions. */
export const reserveCheckout = internalMutation({
  args: { accountId: v.id("accounts"), tier: v.string(), intro, requestId: v.string(), termsVersion: v.string(), standaloneCheckout: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    if (!tierByKey(a.tier)) throw Error("Unknown membership plan.");
    if (a.termsVersion !== MEMBERSHIP_TERMS_VERSION) throw Error("Accept the current membership terms.");
    const account = await ctx.db.get(a.accountId);
    if (!account) throw Error("Please sign in again.");
    const rows = await ctx.db.query("membership_checkouts").withIndex("by_account", q => q.eq("accountId", a.accountId)).collect();
    const retry = a.standaloneCheckout ? rows.find(r => r.requestId === a.requestId) : undefined;
    if (retry) {
      if (retry.bookingId || retry.standaloneCheckout === false || retry.tier !== a.tier || retry.intro !== a.intro || retry.termsVersion !== a.termsVersion)
        throw Error("This checkout does not match your membership selection.");
      return retry;
    }
    const existing = rows.find(r => ["creating", "open"].includes(r.state) && r.expiresAt > Date.now());
    if (existing) {
      const standalone = existing.standaloneCheckout || (existing.standaloneCheckout === undefined && !existing.bookingId && !!existing.sessionId);
      if (a.standaloneCheckout && standalone && existing.tier === a.tier && existing.intro === a.intro && existing.termsVersion === a.termsVersion)
        return existing;
      if (!existing.standaloneCheckout && existing.requestId === a.requestId && existing.tier === a.tier && existing.intro === a.intro) return existing;
      throw Error("You already have a membership checkout open. Complete it or wait for it to expire.");
    }
    // Older standalone attempts predate the discriminator and saved Stripe parameters.
    // A provider Session can exist before its ID is bound to the local reservation.
    const unresolved = rows.find(r => !r.bookingId && ["creating", "open"].includes(r.state) && (
      r.standaloneCheckout === true && (r.sessionId || r.sessionParams) ||
      r.standaloneCheckout === undefined && (r.sessionId || account.stripeCustomerId)
    ));
    if (unresolved) return { ...unresolved, reconcileStandaloneBeforeContinuing: true as const };
    if (a.intro === "credit") throw Error("The welcome credit offer is no longer available. Choose the free first week or start a paid membership.");
    if (account.membershipActive || account.stripeSubscriptionId && !["canceled", "incomplete_expired"].includes(account.membershipStatus ?? ""))
      throw Error("Manage your existing membership in account settings.");
    if (a.intro !== "none" && account.membershipIntroUsed) throw Error("The introductory offer is available once per customer.");
    const id = await ctx.db.insert("membership_checkouts", {
      ...a, standaloneCheckout: a.standaloneCheckout ?? false, createdAt: Date.now(), expiresAt: Date.now() + 35 * 60_000, state: "creating", consentAt: Date.now(),
    });
    return (await ctx.db.get(id))!;
  },
});
export const bindCheckout = internalMutation({
  args: { id: v.id("membership_checkouts"), sessionId: v.string(), bookingId: v.optional(v.id("bookings")) },
  handler: async (ctx, a) => {
    const row = await ctx.db.get(a.id);
    if (!row || row.state === "expired") throw Error("Membership checkout expired.");
    if (row.sessionId && row.sessionId !== a.sessionId) throw Error("Membership checkout already bound.");
    const initialBookingId = a.bookingId ?? row.bookingId;
    const initialBooking = initialBookingId ? await ctx.db.get(initialBookingId) : null;
    await ctx.db.patch(row.accountId,{membershipPerksPendingBookingId:initialBooking?.status === "pending_payment" ? initialBookingId : undefined});
    await ctx.db.patch(row._id, { sessionId: a.sessionId, state: row.state === "complete" ? "complete" : "open", ...(a.bookingId ? { bookingId: a.bookingId } : {}) });
  },
});
export const abandonCheckout = internalMutation({
  args: { id: v.id("membership_checkouts") },
  handler: async (ctx, { id }) => {
    const r = await ctx.db.get(id);
    if (r && r.state === "creating" && !r.sessionId) await ctx.db.patch(id, { state: "expired" });
  },
});

/** Only a server-retrieved Stripe subscription may call this internal mutation. */
export const syncSubscription = internalMutation({
  args: { accountId: v.id("accounts"), subscriptionId: v.string(), tier: v.string(), status: v.string(), subscriptionCreatedAt: v.number(), trialEnd: v.optional(v.number()), cancelAtPeriodEnd: v.boolean(), paidThrough: v.optional(v.number()), checkoutId: v.optional(v.id("membership_checkouts")), expectedCustomerId: v.optional(v.string()), expectedSubscriptionId: v.optional(v.string()), expectedMembershipSnapshot: v.optional(v.string()), adminRefreshToken: v.optional(v.string()) },
  handler: async (ctx, a) => {
    if (a.adminRefreshToken && process.env.ADMIN_SESSION_MEMBERSHIP_REFRESH_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertAdminScopeSession(ctx, a.adminRefreshToken, "payments:write");
      await ctx.db.insert("admin_audit_log", { at: Date.now(), success: true, limited: false, fn: `membershipBenefits.adminRefresh:${a.accountId}` });
    }
    if (!tierByKey(a.tier)) throw Error("Unknown Stripe membership plan.");
    const account = await ctx.db.get(a.accountId);
    if (!account) throw Error("Membership account is missing.");
    if (a.expectedCustomerId !== undefined && (account.stripeCustomerId !== a.expectedCustomerId || account.stripeSubscriptionId !== a.expectedSubscriptionId || a.subscriptionId !== a.expectedSubscriptionId)) throw Error("The billing link changed while refreshing. Review the account and try again.");
    if (a.expectedMembershipSnapshot !== undefined && membershipSnapshot(account) !== a.expectedMembershipSnapshot) throw Error("Membership status changed while refreshing. Review it and try again.");
    if (account.membershipSubscriptionCreatedAt && account.membershipSubscriptionCreatedAt > a.subscriptionCreatedAt) {
      if (a.expectedCustomerId !== undefined) throw Error("The linked subscription is older than the saved billing state. Review it in Stripe.");
      return;
    }
    if (account.stripeSubscriptionId && account.stripeSubscriptionId !== a.subscriptionId && account.membershipActive)
      throw Error("Account already has another active subscription.");
    if (a.checkoutId) {
      const checkout = await ctx.db.get(a.checkoutId);
      if (!checkout || checkout.accountId !== a.accountId || checkout.tier !== a.tier) throw Error("Membership checkout ownership mismatch.");
      await ctx.db.patch(checkout._id, { state: "complete", subscriptionId: a.subscriptionId });
      // Completing a trial consumes the offer even though its first invoice is £0.
      if (checkout.intro !== "none") await ctx.db.patch(a.accountId, { membershipIntroUsed: true, membershipIntroChoice: checkout.intro });
    }
    const savedFirstRentalPaidAt = account.firstRentalPaidAt;
    const firstRentalPaidAt = typeof savedFirstRentalPaidAt === "number" && Number.isSafeInteger(savedFirstRentalPaidAt) && savedFirstRentalPaidAt > 0
      ? savedFirstRentalPaidAt
      : await firstEligibleRentalConfirmationAt(ctx, account);
    await ctx.db.patch(a.accountId, {
      membershipSubscriptionCreatedAt: a.subscriptionCreatedAt,
      stripeSubscriptionId: a.subscriptionId, membershipTier: a.tier,
      membershipStatus: a.status, membershipActive: ["active", "trialing"].includes(a.status),
      ...(a.paidThrough ? { membershipPaidThrough: a.paidThrough } : {}),
      membershipTrialEnd: a.trialEnd, membershipCancelAtPeriodEnd: a.cancelAtPeriodEnd,
      membershipSource: undefined,
      ...(firstRentalPaidAt !== undefined ? { firstRentalPaidAt } : {}),
      // A lifecycle event cannot manufacture paid entitlement. Only paid invoices extend it.
      ...(!["active", "trialing"].includes(a.status) ? { membershipPaidThrough: undefined } : {}),
    });
  },
});

/** Exactly one grant per paid invoice. Receipts containing rentals grant credit ONLY on the recurring membership line. */
export const grantPaidInvoice = internalMutation({
  args: { accountId: v.id("accounts"), subscriptionId: v.string(), invoiceId: v.string(), paidMembershipPence: v.number(), periodEnd: v.number(), checkoutId:v.optional(v.id("membership_checkouts")), historicalBonusPercent:v.optional(v.number()), historicalPriceId:v.optional(v.string()), historicalTermsVersion:v.optional(v.string()), adminRetryToken:v.optional(v.string()), initialRefundedPence:v.optional(v.number()), refundJobId:v.optional(v.id("membership_refund_jobs")), refundLeaseToken:v.optional(v.string()) },
  handler: async (ctx, a) => {
    if (a.adminRetryToken) {
      if (process.env.ADMIN_SESSION_BILLING_PORTAL_V2 === "enabled") {
        if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
        await assertAdminScopeSession(ctx, a.adminRetryToken, "payments:write");
      } else await assertAdmin(ctx, a.adminRetryToken, "membershipBenefits.grantPaidInvoiceRetry");
    }
    if (!Number.isSafeInteger(a.paidMembershipPence) || a.paidMembershipPence <= 0 || !Number.isSafeInteger(a.periodEnd)) throw Error("Invalid paid membership invoice.");
    if (a.initialRefundedPence !== undefined && (!Number.isSafeInteger(a.initialRefundedPence) || a.initialRefundedPence < 0)) throw Error("Invalid refunded membership amount.");
    const existing = await ctx.db.query("membership_credit_grants").withIndex("by_invoice", q => q.eq("invoiceId", a.invoiceId)).unique();
    if (existing) {
      if (existing.accountId !== a.accountId || existing.subscriptionId !== a.subscriptionId || existing.paidMembershipPence !== a.paidMembershipPence) throw Error("Membership invoice ownership mismatch.");
      if (a.historicalBonusPercent !== undefined && existing.historicalBonusPercent !== undefined && (existing.historicalBonusPercent !== a.historicalBonusPercent || existing.historicalPriceId !== a.historicalPriceId || existing.historicalTermsVersion !== a.historicalTermsVersion)) throw Error("Membership invoice historical terms mismatch.");
      if (a.initialRefundedPence !== undefined) await revokeRefundedInvoiceInMutation(ctx, {invoiceId:a.invoiceId,membershipRefundedPence:a.initialRefundedPence});
      return existing._id;
    }
    let recoveryJob: any;
    if (process.env.MEMBERSHIP_HISTORICAL_INVOICE_CREDIT_V1 === "enabled") {
      const refundJob = await ctx.db.query("membership_refund_jobs").withIndex("by_invoice", q => q.eq("invoiceId", a.invoiceId)).unique();
      if (refundJob && refundJob.state !== "done") {
        if (refundJob._id !== a.refundJobId || refundJob.state !== "pending" || !a.refundLeaseToken || refundJob.leaseToken !== a.refundLeaseToken || (refundJob.leaseUntil ?? 0) <= Date.now() || refundJob.accountId !== a.accountId || refundJob.subscriptionId !== a.subscriptionId || a.initialRefundedPence !== a.paidMembershipPence) throw Error("Membership refund requires reconciliation before issuing credit.");
        recoveryJob = refundJob;
      } else if (a.refundJobId || a.refundLeaseToken) throw Error("Membership refund lease expired.");
    } else if (a.refundJobId || a.refundLeaseToken) {
      throw Error("Membership refund processing is disabled.");
    }
    const account = await ctx.db.get(a.accountId);
    if (!account || account.stripeSubscriptionId !== a.subscriptionId) throw Error("Paid invoice subscription does not match the account.");
    const previous = await ctx.db.query("membership_credit_grants").withIndex("by_account", q => q.eq("accountId", a.accountId)).collect();
    const bonusPence = account.membershipIntroChoice === "credit" && !previous.some(r => r.bonusPence > 0) ? 2000 : 0;
    if (a.historicalBonusPercent !== undefined && (!Number.isSafeInteger(a.historicalBonusPercent) || a.historicalBonusPercent < 0 || a.historicalBonusPercent > 100 || !a.historicalPriceId || !a.historicalTermsVersion)) throw Error("Invalid historical membership terms.");
    const earned = a.historicalBonusPercent === undefined ? monthlyCreditPence(a.paidMembershipPence,account.membershipTier) : Math.round(a.paidMembershipPence * (100 + a.historicalBonusPercent) / 100);
    const checkout = a.checkoutId ? await ctx.db.get(a.checkoutId) : null;
    if (a.checkoutId && (!checkout || checkout.accountId !== a.accountId || checkout.subscriptionId !== a.subscriptionId))
      throw Error("First-month credit checkout ownership mismatch.");
    if (checkout?.initialCreditInvoiceId && checkout.initialCreditInvoiceId !== a.invoiceId)
      throw Error("First-month credit is already settled by another invoice.");
    const reservedCredit = checkout?.initialCreditAppliedPence ?? 0;
    const booking = checkout?.bookingId ? await ctx.db.get(checkout.bookingId) : null;
    if (reservedCredit > 0 && (checkout?.intro !== "none" || !booking || booking.membershipCheckoutId !== checkout?._id ||
      Math.round((booking.membershipCreditApplied ?? 0)*100) !== reservedCredit || reservedCredit > earned))
      throw Error("First-month credit does not match the agreed rental payment.");
    const initialCreditAppliedPence = booking?.status === "cancelled" ? 0 : reservedCredit;
    // Preserve the credit promised in an open checkout if a refund creates a
    // debt meanwhile. Only unreserved credit can clear that future-credit offset.
    const debt = membershipCreditDebt(account);
    const debtUsed = Math.min(earned-initialCreditAppliedPence, debt);
    const creditPence = earned - debtUsed;
    if (checkout?.bookingId) {
      const initialBooking = await ctx.db.get(checkout.bookingId);
      await ctx.db.patch(account._id,{membershipPerksPendingBookingId:initialBooking?.status === "pending_payment" ? checkout.bookingId : undefined});
    }
    const signupOffer = checkout?.membershipSignupOfferSaving ?? checkout?.starterOfferSaving ?? 0;
    if (signupOffer > 0) {
      const expectedSignup = checkout?.tier === "plus" ? (checkout.starterOfferSaving === 10 ? 10 : 5) : 10;
      const eligible = checkout?.tier === "plus" || checkout?.tier === "pro" || checkout?.tier === "studio";
      if (!eligible || checkout?.intro !== "none" || signupOffer > expectedSignup || !booking || booking.membershipSignupOfferSaving !== signupOffer || account.membershipSignupOfferUsed || account.starterRentalOfferUsed)
        throw Error("Membership welcome offer has already been used or does not match this checkout.");
      await ctx.db.patch(account._id,{membershipSignupOfferUsed:true});
    }
    if (debtUsed) await ctx.db.patch(account._id, {membershipCreditDebtPence: membershipCreditDebt(account,-debtUsed)});
    const {checkoutId: _checkoutId, adminRetryToken: _adminRetryToken, initialRefundedPence: _initialRefundedPence, refundJobId: _refundJobId, refundLeaseToken: _refundLeaseToken, ...invoiceReceipt} = a;
    const id = await ctx.db.insert("membership_credit_grants", { ...invoiceReceipt, creditPence, earnedCreditPence:earned, initialCreditAppliedPence, bonusPence, revokedPence: 0, createdAt: Date.now() });
    const issue = (amount: number, reason: string, spent = 0) => ctx.db.insert("credits", {
      accountId: a.accountId, amount: amount / 100, remaining: (amount-spent) / 100, currency: "GBP", reason,
      createdAt: Date.now(), expiresAt: Date.now() + 365 * 86400000, status: amount === spent ? "spent" : "active",
      membershipInvoiceId: a.invoiceId, membershipGrantId: id,
    });
    const creditId = await issue(creditPence, "Paid membership · plan rental credit", initialCreditAppliedPence);
    const bonusCreditId = bonusPence ? await issue(bonusPence, "One-time membership welcome credit") : undefined;
    await ctx.db.patch(id, { creditId, bonusCreditId });
    if (checkout) await ctx.db.patch(checkout._id,{initialCreditInvoiceId:a.invoiceId});
    if (initialCreditAppliedPence > 0 && booking) await ctx.db.patch(booking._id,{membershipCreditGrantId:id});
    if (a.periodEnd > (account.membershipPaidThrough ?? 0)) await ctx.db.patch(a.accountId, { membershipPaidThrough: a.periodEnd });
    if (a.initialRefundedPence !== undefined) await revokeRefundedInvoiceInMutation(ctx, {invoiceId:a.invoiceId,membershipRefundedPence:a.initialRefundedPence});
    if (recoveryJob) await ctx.db.patch(recoveryJob._id, {state:"done",retryAt:undefined,leaseToken:undefined,leaseUntil:undefined,updatedAt:Date.now()});
    return id;
  },
});

export const deliveryAvailable = internalQuery({
  args: { accountId: v.id("accounts"), month: v.string(), prospective: v.optional(v.boolean()) },
  handler: async (ctx, { accountId, month, prospective }) => studioDeliveryAvailable(ctx, await ctx.db.get(accountId), month, prospective),
});

/** Unverified guest stub grants no session and no access to existing account balances. */
export const bootstrapCheckoutAccount = internalMutation({
 args:{email:v.string(),name:v.string(),seedHash:v.string(),termsAndPrivacyAcknowledged:v.boolean(),accountTermsVersion:v.string(),privacyNoticeVersion:v.string()},
 handler:async(ctx,a)=>{
  const policy=await ctx.runQuery(api.settings.get,{});
  if(!a.termsAndPrivacyAcknowledged||a.accountTermsVersion!==legalVersionForPolicy(policy)||a.privacyNoticeVersion!==CURRENT_PRIVACY_NOTICE_VERSION)
   throw Error("Accept the current account Terms and Privacy Notice before creating a membership account.");
  const email=a.email.trim().toLowerCase();
  const emailLookup=await findAccountByNormalizedEmail(ctx,email);
  if(emailLookup.ambiguous)throw Error("An account with that email already exists. Sign in to your existing account.");
  const existing=emailLookup.account;
  const acceptedAt=Date.now();
  if(existing){
   if(existing.checkoutSeedHash===a.seedHash&&!existing.hash&&!existing.googleId&&!existing.stripeSubscriptionId){
    await ctx.db.patch(existing._id,{accountTermsVersion:a.accountTermsVersion,accountTermsAcceptedAt:acceptedAt,privacyNoticeVersion:a.privacyNoticeVersion,privacyNoticeAcknowledgedAt:acceptedAt});
    return (await ctx.db.get(existing._id))!;
   }
   throw Error("Sign in to your existing account before adding a membership.");
  }
  await assertNormalizedAccountEmailAvailable(ctx,email);
  const id=await ctx.db.insert("accounts",{email,normalizedEmail:email.trim().toLowerCase(),name:a.name,checkoutSeedHash:a.seedHash,emailVerificationRequired:true,accountTermsVersion:a.accountTermsVersion,accountTermsAcceptedAt:acceptedAt,privacyNoticeVersion:a.privacyNoticeVersion,privacyNoticeAcknowledgedAt:acceptedAt,createdAt:acceptedAt});await ensureReferralCode(ctx,id);return (await ctx.db.get(id))!;
 }
});

export const byRequest = internalQuery({
 args:{requestId:v.string(),email:v.string()},
 handler:async(ctx,a)=>{const row=await ctx.db.query("membership_checkouts").withIndex("by_request",q=>q.eq("requestId",a.requestId)).unique();if(!row)return null;const account=await ctx.db.get(row.accountId);if(!account||account.email!==a.email.trim().toLowerCase())return null;return row;}
});
export const saveSessionParams = internalMutation({
 args:{id:v.id("membership_checkouts"),bookingId:v.id("bookings"),sessionParams:v.string()},
 handler:async(ctx,a)=>{const row=await ctx.db.get(a.id);if(!row||row.state!=="creating")throw Error("Membership checkout is no longer being prepared.");if(row.sessionParams&&row.sessionParams!==a.sessionParams)throw Error("Membership checkout has already been prepared.");await ctx.db.patch(a.id,{bookingId:a.bookingId,sessionParams:a.sessionParams});}
});

export const saveStandaloneSessionParams = internalMutation({
  args: { id: v.id("membership_checkouts"), sessionParams: v.string() },
  handler: async (ctx, { id, sessionParams }) => {
    const row = await ctx.db.get(id);
    if (!row?.standaloneCheckout || row.bookingId) throw Error("This is not a standalone membership checkout.");
    if (row.state === "expired") throw Error("This membership checkout has expired.");
    if (row.sessionParams) return row.sessionParams;
    if (row.state !== "creating" || row.sessionId || row.expiresAt <= Date.now())
      throw Error("This membership checkout is no longer being prepared.");
    await ctx.db.patch(id, { sessionParams });
    return sessionParams;
  },
});

export const closeStandaloneCheckout = internalMutation({
  args: { id: v.id("membership_checkouts"), sessionId: v.optional(v.string()) },
  handler: async (ctx, { id, sessionId }) => {
    const row = await ctx.db.get(id);
    if (!row || row.bookingId || row.standaloneCheckout === false || row.state === "complete" || row.sessionId !== sessionId)
      throw Error("This membership checkout changed while it was being checked.");
    await ctx.db.patch(id, { state: "expired" });
  },
});

export const revokeRefundedInvoice = internalMutation({
 args:{invoiceId:v.string(),membershipRefundedPence:v.number(),refundJobId:v.optional(v.id("membership_refund_jobs")),leaseToken:v.optional(v.string())},
 handler:async(ctx,args)=>{
  if(args.refundJobId){if(process.env.MEMBERSHIP_HISTORICAL_INVOICE_CREDIT_V1!=="enabled")throw Error("Membership refund processing is disabled.");const job=await ctx.db.get(args.refundJobId);if(!job||job.state!=="pending"||job.invoiceId!==args.invoiceId||!args.leaseToken||job.leaseToken!==args.leaseToken||(job.leaseUntil??0)<=Date.now())throw Error("Membership refund lease expired.");const account=await ctx.db.get(job.accountId);const grant=await ctx.db.query("membership_credit_grants").withIndex("by_invoice",q=>q.eq("invoiceId",args.invoiceId)).unique();if(!account||account.stripeSubscriptionId!==job.subscriptionId||!grant||grant.accountId!==job.accountId||grant.subscriptionId!==job.subscriptionId)throw Error("Membership refund ownership changed.");}
  return revokeRefundedInvoiceInMutation(ctx,args);
 },
});

async function revokeRefundedInvoiceInMutation(ctx:MutationCtx,a:{invoiceId:string;membershipRefundedPence:number}){
  const grant=await ctx.db.query("membership_credit_grants").withIndex("by_invoice",q=>q.eq("invoiceId",a.invoiceId)).unique();if(!grant)return;
  if(!Number.isSafeInteger(a.membershipRefundedPence)||a.membershipRefundedPence<0)throw Error("Invalid membership refund.");
  const refunded=Math.min(grant.paidMembershipPence,a.membershipRefundedPence);
  if(refunded<=(grant.membershipRefundedPence??0))return;
  const target=Math.round((grant.earnedCreditPence??monthlyCreditPence(grant.paidMembershipPence))*refunded/grant.paidMembershipPence)+(refunded===grant.paidMembershipPence?grant.bonusPence:0);
  let need=Math.max(0,target-grant.revokedPence);
  const accountForReservation=await ctx.db.get(grant.accountId);
  if(accountForReservation)membershipCreditDebt(accountForReservation);
  const groups=accountForReservation?await Promise.all([
   ctx.db.query("bookings").withIndex("by_account_status",q=>q.eq("accountId",grant.accountId).eq("status","pending_payment")).take(101),
   ctx.db.query("bookings").withIndex("by_guestEmail_status",q=>q.eq("guestEmail",accountForReservation.email.trim().toLowerCase()).eq("status","pending_payment")).take(101),
   ctx.db.query("bookings").withIndex("by_account_status",q=>q.eq("accountId",grant.accountId).eq("status","pending_verification")).take(101),
   ctx.db.query("bookings").withIndex("by_guestEmail_status",q=>q.eq("guestEmail",accountForReservation.email.trim().toLowerCase()).eq("status","pending_verification")).take(101),
  ]):[[],[],[],[]];
  if(groups.some(rows=>rows.length>100))throw Error("Open credit reservations need reconciliation before reversing membership credit.");
  const pending=[...new Map([...groups[0],...groups[1].filter(b=>b.accountId==null),...groups[2],...groups[3].filter(b=>b.accountId==null)].filter(b=>b.status==="pending_payment"||b.checkoutCreditState!=="spent"&&!b.paidConfirmedAt).map(b=>[String(b._id),b])).values()];
  const credits=await ctx.db.query("credits").withIndex("by_account",q=>q.eq("accountId",grant.accountId)).collect();
  const reservedBySource=new Map<string,number>();
  for(const b of pending.filter(b=>b.creditAllocations))for(const allocation of b.creditAllocations!)reservedBySource.set(allocation.creditId,(reservedBySource.get(allocation.creditId)??0)+Math.round(allocation.amount*100));
  const operations=await ctx.db.query("rental_credit_reservations").withIndex("by_account_state",q=>q.eq("accountId",grant.accountId).eq("state","reserved")).take(501);
  if(operations.length>500)throw Error("Open credit reservations need reconciliation before reversing membership credit.");
  for(const operation of operations){if(await isFoldedDraftCreditReservation(ctx,operation,grant.accountId))continue;for(const allocation of operation.allocations){if(!Number.isSafeInteger(allocation.amountPence)||allocation.amountPence<0)throw Error("An account-credit reservation needs reconciliation.");reservedBySource.set(String(allocation.creditId),(reservedBySource.get(String(allocation.creditId))??0)+allocation.amountPence);}}
  let reserved=Math.max(0,pending.filter(b=>!b.creditAllocations).reduce((n,b)=>n+Math.round(((b.creditApplied??0)-(b.membershipCreditApplied??0))*100),0)-credits.filter(c=>c.status==="active").reduce((n,c)=>n+(c.revokedPendingPence??0),0));
  // Cancellation can restore first-month credit into a new linked credit row.
  // Revoke that balance too; a returned rental must not turn it into free money.
  const grantCreditIds = new Set([grant.creditId,grant.bonusCreditId,...credits.filter(c=>c.membershipGrantId===grant._id).map(c=>c._id)]);
  for(const id of grantCreditIds){
    const c=id?await ctx.db.get(id):null;if(!c||!need)continue;
    const remaining=Math.round(c.remaining*100),alreadyFrozen=c.revokedPendingPence??0;
    const exact=Math.max(0,(reservedBySource.get(c._id)??0)-alreadyFrozen);
    const protect=Math.min(Math.max(0,remaining-alreadyFrozen),exact+reserved);
    const take=Math.min(Math.max(0,remaining-alreadyFrozen-protect),need);need-=take;
    const freeze=Math.min(protect,need);need-=freeze;reserved=Math.max(0,reserved-Math.max(0,freeze-exact));
    await ctx.db.patch(c._id,{remaining:(remaining-take)/100,revokedPendingPence:alreadyFrozen+freeze,revokedAmount:(c.revokedAmount??0)+(take+freeze)/100,...(remaining===take&&c.status==="active"?{status:"spent"}:{})});
  }
  const account=await ctx.db.get(grant.accountId);
  if(account){await ctx.db.patch(account._id,{membershipCreditDebtPence:membershipCreditDebt(account,need),...(refunded===grant.paidMembershipPence&&account.membershipPaidThrough===grant.periodEnd?{membershipPaidThrough:undefined}:{})});}
  await ctx.db.patch(grant._id,{membershipRefundedPence:refunded,revokedPence:target});
}
