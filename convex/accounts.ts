import { assertVerificationArchive } from "./verificationArchive";
import { originalRentalInvoiceAvailable } from "./lib/legacyInvoiceEvidence";
import { issuedRentalReturnStatement } from "./lib/returnStatementDelivery";
import { rentalReturnRecord } from "../shared/rentalWindow";
import { projectItemHandover } from "./lib/projectItemHandover";
import { revokeAccountSession } from "./lib/accountSessionRevocation";
import { confirmedPriceAdjustmentInvoiceSummaries } from "./priceAdjustmentInvoice";
import { laterPickupProjection, renterHandoverDetails } from "./lib/laterPickupProjection";
import { verificationDocumentProjection } from "./lib/verificationDocumentProjection";
import { diditRenterRetryPending } from "../shared/diditRenterRetryPending";
import { laterPickupBlocked } from "../shared/rentalHandover";
import { revokeChangedProfileVerification } from "./lib/profileVerification";
import { bookingVerificationExpired, renterVerificationNote, verificationExpired, verificationNoticeBlocked, verificationPickupIssue, verificationValidUntil, verificationWindowClosed } from "../shared/verificationProgress";
import { enqueueVerifiedGuestClaims } from "./lib/guestRentalClaimQueue";
import { renterRentalActionReadyWithSource } from "./lib/renterRentalActionGate";
import { bookingVerificationProvenance, hasValidPaidCheckoutTimestamp, paidCheckoutStockReviewPending } from "../shared/renterRentalActionGate";
import { customerDiditRetryAvailable } from "../shared/diditFailureReason";
import { hasSuccessfulPaidCheckoutReceipt } from "./lib/paidCheckoutReceipt";
import { unpaidCheckoutCancellationAvailable } from "./lib/unpaidCheckoutCancellation";
import { verificationSourceReady } from "./lib/verificationSourceFence";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { ensureReferralCode } from "./lib/referrals";
import { belongsToRentalAccount, hasUniqueVerifiedRentalEmail, hasVerifiedRentalEmail, rentalOwnedByAccount, rentalsForAccount } from "./lib/rentalAccount";
import { checkoutBenefitAccount, membershipRentalBenefitAccount } from "./lib/rentalBenefitAccount";
import { requiresDroneLicence, droneLicenceStatusForRental } from "./lib/droneVerification";
import { availableCreditRows } from "./lib/checkoutCredit";
import { loyaltyProgress, celebratedLoyaltyLevel, ENCORE_POLICY_VERSION } from "./lib/loyalty";
import { membershipActiveNow, membershipTierFor } from "../shared/membership";
import { accountVerificationBadge, accountVerificationReady } from "./lib/accountVerificationReady";
import { deletePrivateFile } from "./lib/privateStorage";
import { droneDocumentType } from "./lib/droneDocument";
import {
  action,
  query,
  mutation,
  internalQuery,
  internalMutation,
} from "./_generated/server";
import { api, internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { listingRentalImages } from "./lib/catalogImages";
import { gafferCancellationFacts } from "./lib/gafferCancellationFacts";
import { stream, mergedStream } from "convex-helpers/server/stream";
import schema from "./schema";
import { accountAuthError, validAccountEmail } from "../shared/accountAuth";
import { CURRENT_PRIVACY_NOTICE_VERSION, legalVersionForPolicy } from "../shared/legalVersioning";
import { gafferBookingLineItemIsValid, gafferBookingLineItemsHaveOrderedDates } from "../shared/gafferBookingContext";
import { assertNormalizedAccountEmailAvailable, findAccountByNormalizedEmail } from "./lib/normalizedAccountEmail";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

// ── crypto helpers (Web Crypto, available in Convex actions) ──────
const toHex = (b: Uint8Array) =>
  Array.from(b)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
const fromHex = (h: string) =>
  new Uint8Array((h.match(/.{1,2}/g) ?? []).map((x) => parseInt(x, 16)));
function randomHex(n: number) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return toHex(b);
}
async function pbkdf2(password: string, saltHex: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fromHex(saltHex), iterations: 100000, hash: "SHA-256" },
    key,
    256,
  );
  return toHex(new Uint8Array(bits));
}

const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const PASSWORD_SIGNIN_WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_SIGNIN_ATTEMPT_LIMIT = 8;
// Use the same PBKDF2 cost when the email has no usable password, so the
// public sign-in action returns the same credential error for every state.
const DUMMY_PASSWORD_SALT_HEX = "00112233445566778899aabbccddeeff";

// ── internal db helpers ──────────────────────────────────────────
export const _byEmail = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const result = await findAccountByNormalizedEmail(ctx, email);
    return result.ambiguous ? null : result.account;
  },
});

/** Resolve the AUTHENTICATED account from a session token (for checkout member perks —
 * so a member discount can't be claimed by merely typing a member's email). */
export const _byToken = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account=await resolve(ctx,token);
    if (!account) return null;
    return checkoutBenefitAccount(ctx,account);
  },
});

export const _verificationBadgeByToken = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account = await resolve(ctx, token);
    return account ? accountVerificationBadge(ctx, account) : null;
  },
});

export const _ownsRental = internalQuery({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async (ctx, { token, bookingId }) => rentalOwnedByAccount(ctx, await ctx.db.get(bookingId), await resolve(ctx, token)),
});

export const _create = internalMutation({
  args: {
    email: v.string(),
    salt: v.string(),
    hash: v.string(),
    name: v.optional(v.string()),
    token: v.string(),
    pendingEmailVerification: v.optional(v.boolean()),
    accountTermsVersion: v.string(),
    accountTermsAcceptedAt: v.number(),
    privacyNoticeVersion: v.string(),
    privacyNoticeAcknowledgedAt: v.number(),
  },
  handler: async (ctx, a) => {
    const email = a.email.trim().toLowerCase();
    await assertNormalizedAccountEmailAvailable(ctx, email);
    const accountId = await ctx.db.insert("accounts", {
      email,
      normalizedEmail: email,
      salt: a.salt,
      hash: a.hash,
      emailVerificationRequired: !!a.pendingEmailVerification,
      name: a.name,
      accountTermsVersion: a.accountTermsVersion,
      accountTermsAcceptedAt: a.accountTermsAcceptedAt,
      privacyNoticeVersion: a.privacyNoticeVersion,
      privacyNoticeAcknowledgedAt: a.privacyNoticeAcknowledgedAt,
      createdAt: Date.now(),
    });
    await ensureReferralCode(ctx,accountId);
    await _applyPendingCollectiveGrant(ctx, accountId, email);
    const now = Date.now();
    if(!a.pendingEmailVerification)await ctx.db.insert("sessions", { token: a.token, accountId, createdAt: now, expiresAt: now + SESSION_TTL_MS });
    return accountId;
  },
});

/** If a Creative Collective admin already approved this email for a complimentary
 *  membership before an account existed (`collective_applications.grantActive === true`),
 *  apply it to the freshly created account. Shared by both signup paths — password
 *  (`_create` above) and Google (`_upsertGoogle`'s insert-new-row branch in googleAuth.ts;
 *  the "link Google onto an existing account" branch never calls this — that account
 *  already got its grant applied once, either here or by an admin grant/revoke). */
export async function _applyPendingCollectiveGrant(ctx: any, accountId: any, email: string) {
  const apps = await ctx.db
    .query("collective_applications")
    .withIndex("by_email", (q: any) => q.eq("email", email))
    .collect();
  const grant = apps.find((a: any) => a.grantActive === true && a.grantedTier);
  if (!grant) return;
  await ctx.db.patch(accountId, {
    membershipTier: grant.grantedTier,
    membershipActive: true,
    membershipSource: "collective-comp",
  });
}

export const _session = internalMutation({
  args: { accountId: v.id("accounts"), token: v.string(), expectedPasswordHash: v.optional(v.string()) },
  handler: async (ctx, { accountId, token, expectedPasswordHash }) => {
    const account = await ctx.db.get(accountId);
    if (!account || account.blockedAt != null || account.emailVerificationRequired === true ||
        expectedPasswordHash !== undefined && account.hash !== expectedPasswordHash)
      throw new ConvexError(expectedPasswordHash !== undefined
        ? accountAuthError("INVALID_CREDENTIALS")
        : accountAuthError(account?.blockedAt != null ? "ACCOUNT_BLOCKED" : "EMAIL_VERIFICATION_REQUIRED"));
    const now = Date.now();
    await ctx.db.patch(accountId, { passwordSignInWindowStartedAt: undefined, passwordSignInAttemptCount: undefined });
    await ctx.db.insert("sessions", { token, accountId, createdAt: now, expiresAt: now + SESSION_TTL_MS });
    if (account.emailVerifiedAt && !account.emailVerificationRequired) await enqueueVerifiedGuestClaims(ctx,accountId);
  },
});

/** Reserve one of eight password checks per account in a 15-minute fixed
 * window. The counter lives on the account row, so arbitrary emails cannot
 * create an unbounded number of limiter rows. The window expires lazily on the
 * next attempt; success and password changes clear it. Convex actions do not
 * expose the source IP, so this is keyed by the normalized account email. */
export const _reservePasswordSignInAttempt = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    if (!validAccountEmail(email) || email !== email.trim().toLowerCase()) return null;
    const result = await findAccountByNormalizedEmail(ctx, email);
    const account = result.ambiguous ? null : result.account;
    if (!account || account.blockedAt != null || account.emailVerificationRequired === true ||
        !account.hash || !account.salt) return null;

    const now = Date.now();
    let windowStartedAt = account.passwordSignInWindowStartedAt;
    let attempts = account.passwordSignInAttemptCount ?? 0;
    if (!Number.isSafeInteger(windowStartedAt) || windowStartedAt! > now || now - windowStartedAt! >= PASSWORD_SIGNIN_WINDOW_MS ||
        !Number.isSafeInteger(attempts) || attempts < 0) {
      windowStartedAt = now;
      attempts = 0;
    }
    if (attempts >= PASSWORD_SIGNIN_ATTEMPT_LIMIT) return { throttled: true as const };

    await ctx.db.patch(account._id, {
      passwordSignInWindowStartedAt: windowStartedAt,
      passwordSignInAttemptCount: attempts + 1,
    });
    return { accountId: account._id, salt: account.salt, hash: account.hash, throttled: false as const };
  },
});

/** Sweep expired sessions in bounded batches, preserving legacy sessions without expiry. */
export const sweepExpiredSessions = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!backgroundJobsEnabled()) return;
    const now = Date.now();
    const rows = await ctx.db
      .query("sessions")
      .withIndex("by_expiry", (q) => q.gte("expiresAt", 0).lt("expiresAt", now))
      .take(100);
    let n = 0;
    for (const s of rows) {
      if (s.expiresAt != null && s.expiresAt < now) { await ctx.db.delete(s._id); n++; }
    }
    if (rows.length === 100) await ctx.scheduler.runAfter(0, internal.accounts.sweepExpiredSessions, {});
    return { swept: n };
  },
});

/** Remove the account-level Didit reuse grant once its 90-day window ends.
 * Rental-level verification state is deliberately untouched, so an already
 * confirmed or active booking keeps its original approval. The nested-field
 * index and page cap keep the cleanup bounded as the account table grows. */
export const purgeExpiredRentalVerification = internalMutation({
  args: { cursor: v.optional(v.string()), phase: v.optional(v.literal("approved")) },
  handler: async (ctx, { cursor, phase }) => {
    if (!backgroundJobsEnabled()) return;
    const now = Date.now();
    // Older rows can have an expiry later than the canonical 90-day boundary.
    // Scan the approval-time index as a second bounded pass to find those too.
    const query = phase === "approved"
      ? ctx.db.query("accounts").withIndex("by_rental_verification_approved", q =>
        q.gt("rentalVerification.verifiedAt", 0).lte("rentalVerification.verifiedAt", now - 90 * 86400000))
      : ctx.db.query("accounts").withIndex("by_rental_verification_expiry", q =>
        q.gt("rentalVerification.expiresAt", 0).lte("rentalVerification.expiresAt", now));
    const page = await query
      .order("asc")
      .paginate({ cursor: cursor ?? null, numItems: 50, maximumRowsRead: 50 });
    let cleared = 0;
    for (const candidate of page.page) {
      const account = await ctx.db.get(candidate._id);
      const record = account?.rentalVerification;
      const indexedRecord = candidate.rentalVerification;
      if (!account || !record || !indexedRecord ||
        (!phase && (!Number.isSafeInteger(record.expiresAt) || record.expiresAt > now)) ||
        record.sourceBookingId !== indexedRecord.sourceBookingId ||
        record.verifiedAt !== indexedRecord.verifiedAt ||
        !Object.is(record.expiresAt, indexedRecord.expiresAt)) continue;
      const canonicalExpiry = verificationValidUntil(record);
      if (!Number.isSafeInteger(canonicalExpiry)) continue;
      if (canonicalExpiry! > now) {
        if (record.expiresAt !== canonicalExpiry)
          await ctx.db.patch(account._id, { rentalVerification: { ...record, expiresAt: canonicalExpiry! } });
        continue;
      }
      await ctx.db.patch(account._id, { rentalVerification: undefined, idVerified: false });
      cleared++;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.accounts.purgeExpiredRentalVerification, { cursor: page.continueCursor, ...(phase ? { phase } : {}) });
    else if (!phase) await ctx.scheduler.runAfter(0, internal.accounts.purgeExpiredRentalVerification, { phase: "approved" });
    return { cleared, hasMore: !page.isDone || !phase };
  },
});

// ── public actions ───────────────────────────────────────────────
export const signUp = action({
  args: { email: v.string(), password: v.string(), name: v.optional(v.string()), next: v.optional(v.union(v.literal("chat"),v.literal("review"),v.literal("verification"),v.literal("invoices"))), bookingId: v.optional(v.id("bookings")), termsAndPrivacyAcknowledged: v.boolean(), termsVersion: v.string(), privacyNoticeVersion: v.string() },
  handler: async (ctx, { email, password, name, next, bookingId, termsAndPrivacyAcknowledged, termsVersion, privacyNoticeVersion }): Promise<{ token: string }> => {
    const e = email.trim().toLowerCase();
    if (!validAccountEmail(e) || password.length < 8 || password.length > 256)
      throw new ConvexError(accountAuthError("SIGNUP_INVALID_INPUT"));
    if (!termsAndPrivacyAcknowledged)
      throw new ConvexError(accountAuthError("SIGNUP_TERMS_REQUIRED"));
    const policy = await ctx.runQuery(api.settings.get, {});
    const currentTermsVersion = legalVersionForPolicy(policy);
    if (termsVersion !== currentTermsVersion || privacyNoticeVersion !== CURRENT_PRIVACY_NOTICE_VERSION)
      throw new ConvexError(accountAuthError("SIGNUP_TERMS_UPDATED"));
    const existing = await ctx.runQuery(internal.accounts._byEmail, { email: e });
    if (existing) throw new ConvexError(accountAuthError("ACCOUNT_EXISTS"));
    const salt = randomHex(16);
    const hash = await pbkdf2(password, salt);
    const token = randomHex(24);
    const acceptedAt = Date.now();
    await ctx.runMutation(internal.accounts._create, {
      email: e, salt, hash, name, token, pendingEmailVerification: true,
      accountTermsVersion: currentTermsVersion, accountTermsAcceptedAt: acceptedAt,
      privacyNoticeVersion: CURRENT_PRIVACY_NOTICE_VERSION, privacyNoticeAcknowledgedAt: acceptedAt,
    });
    await ctx.scheduler.runAfter(0,internal.accountAccess.sendForSignup,{email:e,credentialHash:hash,next,bookingId});
    return { token: "" };
  },
});

export const signIn = action({
  args: { email: v.string(), password: v.string() },
  handler: async (ctx, { email, password }): Promise<{ token: string }> => {
    const e = email.trim().toLowerCase();
    if (!validAccountEmail(e) || !password || password.length > 256)
      throw new ConvexError(accountAuthError("INVALID_INPUT"));
    const attempt: any = await ctx.runMutation(internal.accounts._reservePasswordSignInAttempt, { email: e });
    if (!attempt || attempt.throttled) {
      await pbkdf2(password, DUMMY_PASSWORD_SALT_HEX);
      throw new ConvexError(accountAuthError("INVALID_CREDENTIALS"));
    }
    const hash = await pbkdf2(password, attempt.salt);
    if (hash !== attempt.hash) throw new ConvexError(accountAuthError("INVALID_CREDENTIALS"));
    const token = randomHex(24);
    await ctx.runMutation(internal.accounts._session, { accountId: attempt.accountId, token, expectedPasswordHash: attempt.hash });
    return { token };
  },
});

// ── token-scoped queries / mutations ─────────────────────────────
async function resolve(ctx: any, token: string) {
  const s = await ctx.db
    .query("sessions")
    .withIndex("by_token", (q: any) => q.eq("token", token))
    .first();
  if (!s || (s.expiresAt != null && s.expiresAt <= Date.now())) return null;
  const account=await ctx.db.get(s.accountId);return account?.blockedAt!=null||account?.emailVerificationRequired===true?null:account;
}

export const _billingPortalTarget = internalQuery({args:{token:v.string()},handler:async(ctx,{token})=>{
  const account=await resolve(ctx,token);
  if(!account?.stripeCustomerId)return null;
  return {accountId:account._id,customerId:account.stripeCustomerId,subscriptionId:account.stripeSubscriptionId??null};
}});

export const checkoutVerification = query({
  args: { token:v.string(), name:v.string(), address:v.string(), starts:v.array(v.number()) },
  handler: async (ctx,{token,name,address,starts}) => {
    if(name.length>200||address.length>1000)return null;
    return accountVerificationReady(ctx,await resolve(ctx,token),name,address,starts);
  },
});

export const me = query({
  args: { token: v.string(), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { token }) => {
    const a: any = await resolve(ctx, token);
    if (!a) return null;
    const [benefitAccount,loyalty,verification,verificationBadge] = await Promise.all([
      membershipRentalBenefitAccount(ctx,a),
      loyaltyProgress(ctx,a),
      accountVerificationReady(ctx,a),
      accountVerificationBadge(ctx,a),
    ]);
    const credits: Array<{availablePence:number;kind:"refund"|"earned"}> | null = await availableCreditRows(ctx, a._id).catch(() => null);
    const storeCredit = credits ? credits.reduce((sum, credit) => sum + credit.availablePence, 0) / 100 : null;
    const uploadedAvatarUrl = a.avatarStorageId && a.avatarStorageId === a.avatarOwnedStorageId ? await ctx.storage.getUrl(a.avatarStorageId) : null;
    return {
      referralCode:a.referralCode??null,
      creditBalanceStatus:credits ? "available" as const : "unavailable" as const,
      refundCredit:credits ? credits.filter(c=>c.kind==="refund").reduce((sum,c)=>sum+c.availablePence,0)/100 : null,
      earnedCredit:credits ? credits.filter(c=>c.kind==="earned").reduce((sum,c)=>sum+c.availablePence,0)/100 : null,
      loyaltyLevel:loyalty.level,loyaltyPercent:loyalty.percent,loyaltyCelebratedLevel:celebratedLoyaltyLevel(a),
      loyaltyEligible: loyalty.eligible,
      loyaltyCompleted: loyalty.completed,
      loyaltyAdminAssigned: a.adminEncoreLevel != null,
      loyaltyHistoricalLevel: loyalty.historicalLevel,
      membershipFirstCleanRentalCompletedAt: benefitAccount.membershipFirstCleanRentalCompletedAt ?? null,
      loyaltyCelebrated: loyalty.completed === null || celebratedLoyaltyLevel(a) >= loyalty.completed,
      membershipPerksPending: !!a.membershipPerksPendingBookingId,
      _id: a._id,
      email: a.email,
      emailVerified: hasVerifiedRentalEmail(a),
      name: a.name ?? null,
      phone: a.phone ?? null,
      address: a.address ?? null,
      marketingEmails: a.marketingEmails ?? false,
      profileWriteRevision: a.profileWriteRevision ?? 0,
      favorites: (a.favorites ?? []) as string[],
      avatarUrl: uploadedAvatarUrl ?? a.googleAvatarUrl ?? null,
      hasUploadedAvatar: !!uploadedAvatarUrl,
      canReuseCheckoutPhoto: !!uploadedAvatarUrl && Number.isSafeInteger(a.emailVerifiedAt) && a.emailVerifiedAt > 0 && a.emailVerifiedAt <= Date.now() && a.emailVerificationRequired !== true,
      idVerified: !!verificationBadge,
      verificationValidUntil: verificationBadge?.expiresAt ?? null,
      verificationReadyUntil: verification?.proofExpiresAt ?? null,
      hasPassword: !!a.hash,
      membershipTier: membershipTierFor(a) ?? null,
      membershipAdminGranted: !!a.adminMembershipTier && a.adminMembershipTier !== "standard",
      membershipBillingTier: a.stripeSubscriptionId ? a.membershipTier ?? null : null,
      membershipHasBillingSubscription: !!a.stripeSubscriptionId,
      membershipIsCollectiveComp: a.membershipSource === "collective-comp",
      membershipActive: membershipActiveNow(a),
      membershipStatus: a.membershipStatus ?? null,
      membershipPaidThrough: a.membershipPaidThrough ?? null,
      membershipTrialEnd: a.membershipTrialEnd ?? null,
      membershipCancelAtPeriodEnd: a.membershipCancelAtPeriodEnd ?? false,
      membershipIntroUsed: a.membershipIntroUsed ?? false,
      freeAccessoryMonth: a.freeAccessoryMonth ?? null,
      freeAccessoryUsed: a.freeAccessoryUsed ?? 0,
      storeCredit,
      customerActionsEnabled: process.env.CUSTOMER_BOOKING_ACTIONS === "true",
    };
  },
});

export const _useFreeAccessories = internalMutation({
  args: { email: v.string(), month: v.string(), count: v.number() },
  handler: async (ctx, { email, month, count }) => {
    const a: any = await ctx.db
      .query("accounts")
      .withIndex("by_email", (q) => q.eq("email", email.trim().toLowerCase()))
      .first();
    if (!a) return;
    const used = a.freeAccessoryMonth === month ? a.freeAccessoryUsed ?? 0 : 0;
    await ctx.db.patch(a._id, { freeAccessoryMonth: month, freeAccessoryUsed: used + count });
  },
});

export const _setMembership = internalMutation({
  args: { email: v.string(), tier: v.string(), subscriptionId: v.optional(v.string()) },
  handler: async (ctx, { email, tier, subscriptionId }) => {
    const a = await ctx.db
      .query("accounts")
      .withIndex("by_email", (q) => q.eq("email", email.trim().toLowerCase()))
      .first();
    if (a)
      await ctx.db.patch(a._id, {
        membershipTier: tier,
        membershipActive: true,
        stripeSubscriptionId: subscriptionId,
      });
  },
});

/** Admin-granted complimentary membership for an approved Creative Collective member
 *  (professionals → "pro", gear-providers → "plus"). Marked `membershipSource:
 *  "collective-comp"` so it's never confused with — or clobbered by — a real Stripe
 *  subscription. No-op if the account doesn't exist yet (the applicant hasn't signed up);
 *  `collective_applications.grantActive` is the source of truth until then, applied by
 *  `_applyPendingCollectiveGrant` at signup time. */
export const _grantComplimentaryMembership = internalMutation({
  args: { email: v.string(), tier: v.string() },
  handler: async (ctx, { email, tier }) => {
    const a = await ctx.db
      .query("accounts")
      .withIndex("by_email", (q) => q.eq("email", email.trim().toLowerCase()))
      .first();
    if (!a || a.membershipActive || a.stripeSubscriptionId) return;
    await ctx.db.patch(a._id, { membershipTier: tier, membershipActive: true, membershipSource: "collective-comp" });
  },
});

/** Revoke a complimentary Creative Collective membership. Only ever touches an account
 *  whose current membership came from `_grantComplimentaryMembership` — never a real paid
 *  subscription (guarded by `membershipSource`). */
export const _revokeComplimentaryMembership = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const a = await ctx.db
      .query("accounts")
      .withIndex("by_email", (q) => q.eq("email", email.trim().toLowerCase()))
      .first();
    if (!a || a.membershipSource !== "collective-comp") return;
    await ctx.db.patch(a._id, { membershipTier: undefined, membershipActive: false });
  },
});

/** Mark an account ID-verified once any of its bookings clears Stripe Identity. */
export const _markVerifiedByEmail = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const a = await ctx.db
      .query("accounts")
      .withIndex("by_email", (q) => q.eq("email", email.trim().toLowerCase()))
      .first();
    if (a) await ctx.db.patch(a._id, { idVerified: true });
  },
});

/** Stash an account-level Stripe Identity session id (crew/member verification). */
export const _setIdSession = internalMutation({
  args: { accountId: v.id("accounts"), sessionId: v.string() },
  handler: async (ctx, { accountId, sessionId }) => {
    await ctx.db.patch(accountId, { idSessionId: sessionId });
  },
});

/** Mark an account ID-verified (called by identity.refreshAccount once Stripe clears it). */
export const _markIdVerified = internalMutation({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, { accountId }) => {
    await ctx.db.patch(accountId, { idVerified: true });
  },
});

export const toggleFavorite = mutation({
  args: { token: v.string(), listingId: v.string() },
  handler: async (ctx, { token, listingId }) => {
    const a: any = await resolve(ctx, token);
    if (!a) throw new Error("unauthorized");
    const cur: string[] = a.favorites ?? [];
    if (!cur.includes(listingId)) {
      const id = ctx.db.normalizeId("listings", listingId);
      if (!id || !(await ctx.db.get(id))) throw new Error("Listing not found");
    }
    const next = cur.includes(listingId)
      ? cur.filter((x) => x !== listingId)
      : [...cur, listingId];
    await ctx.db.patch(a._id, { favorites: next });
    return { favorites: next };
  },
});

export const removeFavorites = mutation({
  args: { token: v.string(), listingIds: v.array(v.string()) },
  handler: async (ctx, { token, listingIds }) => {
    const account: any = await resolve(ctx, token);
    if (!account) throw new Error("unauthorized");
    if (listingIds.length > 100) throw new Error("Too many items");
    const removed = new Set(listingIds);
    const favorites: string[] = (account.favorites ?? []).filter((id: string) => !removed.has(id));
    await ctx.db.patch(account._id, { favorites });
    return { favorites };
  },
});

export const updateProfile = mutation({
  args: {
    token: v.string(),
    name: v.optional(v.string()),
    phone: v.optional(v.string()),
    address: v.optional(v.string()),
    marketingEmails: v.optional(v.boolean()),
    expectedRevision: v.optional(v.number()),
    expected: v.optional(v.object({
      name: v.string(), phone: v.string(), address: v.string(), marketingEmails: v.boolean(),
    })),
  },
  handler: async (ctx, { token, expectedRevision, expected, ...patch }) => {
    const a: any = await resolve(ctx, token);
    if (!a) throw new Error("unauthorized");
    const revision = a.profileWriteRevision ?? 0;
    const current = {
      name: a.name ?? "", phone: a.phone ?? "", address: a.address ?? "", marketingEmails: !!a.marketingEmails,
    };
    if ((expectedRevision !== undefined && expectedRevision !== revision) ||
        (expected && !Object.entries(expected).every(([key, value]) => current[key as keyof typeof current] === value))) {
      if (Object.entries(patch).every(([key, value]) => current[key as keyof typeof current] === value)) return { ok: true };
      throw new Error("Your saved profile changed. Review your details and try again.");
    }
    const identityNameChanged = patch.name != null && await revokeChangedProfileVerification(ctx, a, patch.name);
    await ctx.db.patch(a._id, { ...patch, profileWriteRevision: revision + 1, ...(identityNameChanged ? { rentalVerification: undefined, idVerified: false } : {}) });
    return { ok: true };
  },
});

export const generateAvatarUploadUrl = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const a: any = await resolve(ctx, token);
    if (!a) throw new Error("unauthorized");
    throw new Error("Please refresh the page to upload a photo securely.");
  },
});

/** Set (or clear, when avatarStorageId is omitted) the account profile photo. Kept separate
 * from updateProfile so a normal profile save can never accidentally wipe the avatar. */
export const setAvatar = mutation({
  args: { token: v.string(), avatarStorageId: v.optional(v.id("_storage")) },
  handler: async (ctx, { token, avatarStorageId }) => {
    const a: any = await resolve(ctx, token);
    if (!a) throw new Error("unauthorized");
    if (avatarStorageId) throw new Error("Please upload your photo again.");
    if (a.avatarStorageId && a.avatarStorageId === a.avatarOwnedStorageId) await deletePrivateFile(ctx, a.avatarStorageId);
    await ctx.db.patch(a._id, { avatarStorageId: undefined, avatarOwnedStorageId: undefined, googleAvatarUrl: undefined, googleAvatarRemoved: true, avatarBoundDigest: undefined, avatarUploadRevision: (a.avatarUploadRevision ?? 0) + 1 });
    return { ok: true };
  },
});

export const reserveAvatarUpload = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account = await resolve(ctx, token);
    if (!account) throw new Error("unauthorized");
    const now = Date.now();
    const recent = (account.avatarUploadTimes ?? []).filter((time: number) => time > now - 60_000 && time <= now);
    if (recent.length >= 6) throw new Error("Please wait before uploading another photo.");
    const revision = (account.avatarUploadRevision ?? 0) + 1;
    await ctx.db.patch(account._id, { avatarUploadTimes: [...recent, now], avatarUploadRevision: revision });
    return { accountId: account._id, revision };
  },
});

export const commitAvatarUpload = internalMutation({
  args: { token: v.string(), accountId: v.id("accounts"), revision: v.number(), contentType: v.string(), digest: v.string(), chunks: v.array(v.bytes()) },
  handler: async (ctx, args) => {
    const account = await resolve(ctx, args.token);
    if (!account || account._id !== args.accountId || account.avatarUploadRevision !== args.revision) throw Error("Invalid upload.");
    if (!/^[a-f0-9]{64}$/.test(args.digest) || args.chunks.length < 1 || args.chunks.length > 10 || args.chunks.some(chunk => chunk.byteLength < 1 || chunk.byteLength > 512 * 1024)) throw Error("Invalid upload.");
    const size = args.chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
    if (size > 5 * 1024 * 1024) throw Error("Invalid upload.");
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of args.chunks) { bytes.set(new Uint8Array(chunk), offset); offset += chunk.byteLength; }
    const type = droneDocumentType(bytes, args.contentType);
    if (!type.startsWith("image/")) throw Error("Invalid upload.");
    const digest = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
    if (digest !== args.digest) throw Error("Invalid upload.");
    if (account.avatarBoundRevision === args.revision) {
      if (account.avatarBoundDigest === digest && account.avatarStorageId && account.avatarStorageId === account.avatarOwnedStorageId) return { ok: true };
      throw Error("Photo upload already completed.");
    }
    const storageId = await ctx.storage.store(new Blob([bytes], { type }));
    if (account.avatarStorageId && account.avatarStorageId === account.avatarOwnedStorageId) await deletePrivateFile(ctx, account.avatarStorageId);
    await ctx.db.patch(account._id, { avatarStorageId: storageId, avatarOwnedStorageId: storageId, avatarBoundRevision: args.revision, avatarBoundDigest: digest });
    return { ok: true };
  },
});

export const recordAvatarUpload = internalMutation({
  args: { token: v.string(), accountId: v.id("accounts"), storageId: v.id("_storage"), revision: v.number(), uploadKey: v.string() },
  handler: async (ctx, args) => {
    const account = await resolve(ctx, args.token);
    if (!account || account._id !== args.accountId || account.avatarUploadRevision !== args.revision || !/^[a-f0-9-]{36}$/.test(args.uploadKey)) throw Error("Invalid upload.");
    const previous = await ctx.db.query("avatar_upload_ledger").withIndex("by_storage", q => q.eq("storageId", args.storageId)).unique();
    if (previous) {
      if (previous.accountId !== args.accountId || previous.revision !== args.revision || previous.uploadKey !== args.uploadKey) throw Error("Invalid upload.");
      return;
    }
    await ctx.db.insert("avatar_upload_ledger", { accountId: args.accountId, storageId: args.storageId, revision: args.revision, uploadKey: args.uploadKey, dueAt: Date.now() + 24 * 60 * 60_000 });
  },
});

export const bindAvatarUpload = internalMutation({
  args: { token: v.string(), accountId: v.id("accounts"), storageId: v.id("_storage"), revision: v.number(), uploadKey: v.string() },
  handler: async (ctx, { token, accountId, storageId, revision, uploadKey }) => {
    const account = await resolve(ctx, token);
    if (!account || account._id !== accountId || account.avatarUploadRevision !== revision) throw new Error("unauthorized");
    if (account.avatarBoundRevision === revision) {
      if (account.avatarStorageId === storageId && account.avatarOwnedStorageId === storageId) return { ok: true };
      throw new Error("Photo upload already completed.");
    }
    const upload = await ctx.db.query("avatar_upload_ledger").withIndex("by_storage", q => q.eq("storageId", storageId)).unique();
    if (!upload || upload.accountId !== accountId || upload.revision !== revision || upload.uploadKey !== uploadKey) throw Error("Invalid upload.");
    if (account.avatarStorageId && account.avatarStorageId === account.avatarOwnedStorageId)
      await deletePrivateFile(ctx, account.avatarStorageId);
    await ctx.db.patch(accountId, { avatarStorageId: storageId, avatarOwnedStorageId: storageId, avatarBoundRevision: revision, avatarBoundDigest: undefined });
    await ctx.db.delete(upload._id);
    return { ok: true };
  },
});

export const sweepAvatarUploads = internalMutation({ args: {}, handler: async ctx => {
    if (!backgroundJobsEnabled()) return;
  const now = Date.now();
  const due = await ctx.db.query("avatar_upload_ledger").withIndex("by_due", q => q.lte("dueAt", now)).take(10);
  for (const upload of due) {
    const account = await ctx.db.get(upload.accountId);
    const current = await ctx.db.query("accounts").withIndex("by_avatar", q => q.eq("avatarStorageId", upload.storageId)).first();
    const owned = await ctx.db.query("accounts").withIndex("by_owned_avatar", q => q.eq("avatarOwnedStorageId", upload.storageId)).first();
    if (current || owned) { await ctx.db.delete(upload._id); continue; }
    if (!account?.email) { await ctx.db.patch(upload._id, { dueAt: now + 24 * 60 * 60_000 }); continue; }
    const cases = await ctx.db.query("rental_damage_cases").withIndex("by_account", q => q.eq("accountId", account._id)).first();
    const linked = await ctx.db.query("bookings").withIndex("by_account", q => q.eq("accountId", account._id)).take(51);
    const legacy = await ctx.db.query("bookings").withIndex("by_guestEmail", q => q.eq("guestEmail", account.email.trim().toLowerCase())).filter(q => q.eq(q.field("accountId"), undefined)).take(51);
    let retained = !!cases || linked.length > 50 || legacy.length > 50;
    for (const booking of [...linked, ...legacy]) {
      if (retained) break;
      retained = !!(await ctx.db.query("rental_damage_cases").withIndex("by_booking", q => q.eq("bookingId", booking._id)).first());
    }
    if (retained) { await ctx.db.patch(upload._id, { dueAt: now + 24 * 60 * 60_000 }); continue; }
    await deletePrivateFile(ctx, upload.storageId);
    await ctx.db.delete(upload._id);
  }
} });

export const signOut = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const s = await ctx.db
      .query("sessions")
      .withIndex("by_token", (q) => q.eq("token", token))
      .first();
    if (s) await revokeAccountSession(ctx, s);
  },
});

/** Kept for old clients: cancellation must consult Stripe and preserve the conversation. */
export const deletePending = mutation({
  args: { token: v.string(), bookingId: v.id("bookings") },
  handler: async () => { throw new Error("Refresh this page to cancel checkout safely. Rental conversations are retained."); },
});

export const myBookings = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const a: any = await resolve(ctx, token);
    if (!a) return null;
    const rows = await rentalsForAccount(ctx,a,50);
    return enrichBookings(ctx,rows,a);
  },
});

async function enrichBookings(ctx:any,rows:any[],account:any) {
    const cancellationAssessedAt = Date.now();
    const reviewed = new Set((await Promise.all(rows.map(async (booking:any) => {
      const review = await ctx.db.query("reviews").withIndex("by_booking", (q:any) => q.eq("verifiedBookingId", booking._id)).first();
      return review && (review.moderationStatus !== "rejected" || review.published) ? String(booking._id) : null;
    }))).filter(Boolean));

    // resolve a display image url for a listing (R2 → source → gallery), cached across bookings
    const listingCache = new Map<string, any>();
    const getListing = async (id: any) => {
      const k = String(id);
      if (!listingCache.has(k)) listingCache.set(k, await ctx.db.get(id));
      return listingCache.get(k);
    };
    const heroOf = (l: any): string | null => {
      if (!l) return null;
      const imgs = listingRentalImages(l);
      return imgs?.[0] ?? null;
    };

    const out = [];
    for (const b of rows) {
      const documentProjection = await verificationDocumentProjection(ctx, b);
      const lineItemsComplete = gafferBookingLineItemsHaveOrderedDates(b.lineItems);
      const sourceLines = Array.isArray(b.lineItems) ? b.lineItems.filter(gafferBookingLineItemIsValid) : [];
      const displayedLines = lineItemsComplete ? sourceLines : [];
      let verificationArchiveReady = false;
      if (b.idVerifyStatus === "verified") {
        try { await assertVerificationArchive(ctx, b); verificationArchiveReady = true; }
        catch { verificationArchiveReady = false; }
      }
      const handover = await projectItemHandover(ctx, b, true);
      const collected = new Map(handover?.map(line => [line.lineInstanceId, line.handedOver]));
      const lines = [];
      for (const li of displayedLines) {
        const l = li.listingId == null ? null : await getListing(li.listingId);
        lines.push({
          listingId: li.listingId,
          title: li.title,
          start: li.start,
          end: li.end,
          qty: li.qty,
          handedOver: li.lineInstanceId ? collected.get(li.lineInstanceId) : undefined,
          lineTotal: li.lineTotal,
          pickupTime: li.pickupTime === undefined ? b.pickupTime ?? null : li.pickupTime,
          returnTime: li.returnTime === undefined ? b.returnTime ?? null : li.returnTime,
          slug: (l as any)?.slug ?? null,
          heroImage: heroOf(l),
          imageSources: listingRentalImages(l),
          category: (l as any)?.category ?? null,
          tip: (l as any)?.knowledge?.summary ?? null,
        });
      }
      const starts = displayedLines.map((li: any) => li.start);
      const ends = displayedLines.map((li: any) => li.end);
      const verificationExpiresAt = verificationValidUntil(b);
      // The renter projection only exposes whether approval is usable. Keep
      // the internal late-decision gate and its provenance out of the response.
      const lateApprovalBlocked = b.verificationLateBlockedProviderStatus === "Approved" && !!b.verificationLateBlockedAt;
      const verificationApprovalProven = !lateApprovalBlocked && documentProjection.sourceAllowed && bookingVerificationProvenance(b) !== null;
      const cancellation = gafferCancellationFacts(b, cancellationAssessedAt);
      // Keep contact and location details private until payment, confirmed
      // status and a complete booking-level Didit approval are all recorded.
      const handoverReady = await renterRentalActionReadyWithSource(ctx,b);
      const laterPickupStatus = await laterPickupProjection(ctx,b);
      const creditOnlyCheckout = b.checkoutPaymentStatus === "no_payment_required" &&
        b.checkoutPaymentAmountPence === 0 && b.checkoutExpectedAmountPence === 0 &&
        b.checkoutPaymentCurrency?.toUpperCase() === "GBP" && b.currency?.toUpperCase() === "GBP" &&
        !!b.stripeCheckoutSessionId && !b.stripePaymentIntentId &&
        b.depositAmount === 0 && Number.isFinite(b.creditApplied) && b.creditApplied > 0;
      // The renter can see their own paid pending-verification rentals in the
      // account workspace. Grouping those rows is presentation only: it does
      // not combine their separate payments or release the contact/location
      // fields that remain gated on verification. Account ownership and a
      // successful receipt are sufficient for this pending-state grouping.
      const paidPendingDiditRental = b.status === "pending_verification" &&
        b.verificationProvider === "didit" && b.accountId === account._id &&
        !b.cancellationDecision && !b.returnDecision &&
        hasValidPaidCheckoutTimestamp(b, cancellationAssessedAt) &&
        (hasSuccessfulPaidCheckoutReceipt(b) || creditOnlyCheckout);
      const verifiedRentalOverlapEligible = handoverReady &&
        b.accountId === account._id &&
        /^[a-f0-9]{64}$/.test(account.renterPersonKey ?? "") &&
        b.renterPersonKey === account.renterPersonKey &&
        !b.cancellationDecision && !b.returnDecision &&
        hasValidPaidCheckoutTimestamp(b, cancellationAssessedAt) &&
        (hasSuccessfulPaidCheckoutReceipt(b) || creditOnlyCheckout) &&
        (b.idVerificationSource !== "didit" || !!b.diditSessionId) &&
        (SOURCE_LEVEL_FENCE_READY || await verificationSourceReady(ctx, b));
      const overlapDisplayEligible = paidPendingDiditRental || verifiedRentalOverlapEligible;
      out.push({
        _id: b._id,
        status: b.status,
        canCancelUnpaidCheckout: await unpaidCheckoutCancellationAvailable(ctx, b),
        overlapDisplayEligible,
        idVerifyStatus: b.idVerifyStatus ?? "required",
        laterPickupStatus,
        idVerifiedAt: b.idVerifiedAt ?? null,
        verificationApprovalProven,
        verificationExpiredForRental: bookingVerificationExpired(b),
        verificationPickupIssue: ["confirmed", "pending_verification"].includes(b.status) && b.idVerifyStatus === "verified"
          ? verificationExpired(b) && !verificationApprovalProven ? "expires" : verificationPickupIssue(b)
          : null,
        verificationFailureReason: documentProjection.sourceAllowed && b.diditProviderPendingRevision == null
          ? renterVerificationNote(b.verificationNote, b.idVerifyStatus) : null,
        verificationRetryAvailable: b.idVerifyStatus === "rejected" && documentProjection.sourceAllowed && b.diditProviderPendingRevision == null &&
          b.verificationProvider === "didit" && !!b.diditSessionId && customerDiditRetryAvailable(b.idVerifyStatus, b.verificationNote),
        pickupVerificationIssue: ["pending_verification", "confirmed"].includes(b.status) && b.idVerifyStatus === "verified" ? verificationPickupIssue(b) : null,
        paidConfirmedAt: b.paidConfirmedAt ?? null,
        checkoutPaidAt: b.checkoutPaidAt ?? null,
        stockReviewPending: paidCheckoutStockReviewPending(b),
        verificationConfirmationIssue: b.verificationConfirmationIssue ?? null,
        verificationExpiresAt,
        cancellation,
        handoverDetails: renterHandoverDetails(b, handoverReady, laterPickupStatus),
        lineItems: lines,
        total: b.total,
        subtotal: b.subtotal,
        discount: b.discount,
        deliveryFee: b.deliveryFee ?? 0,
        creditApplied: b.creditApplied ?? 0,
        depositAmount: b.depositAmount,
        depositHoldAmount: b.depositHoldAmount ?? 0,
        depositHoldStatus: b.depositHoldStatus ?? null,
        securityPolicyVersion: b.securityPolicyVersion ?? null,
        savedCardStatus: b.savedCardStatus ?? null,
        savedCardLimit: b.savedCardLimit ?? null,
        securityHoldPolicyVersion:b.securityHoldPolicyVersion??null,securityHoldDueAt:b.securityHoldDueAt??null,
        depositHoldExpiresAt: b.depositHoldExpiresAt ?? null,
        depositHoldRenewalStatus: b.depositHoldRenewalStatus ?? null,
        depositHoldReleasePending: (b.depositHoldPreviousIntentIds?.length ?? 0) > 0,
        depositRefunded: b.depositRefunded ?? false,
        hasReturnStatement: !!issuedRentalReturnStatement(b),
        returnRecord: rentalReturnRecord(b),
        receiptAvailable: await originalRentalInvoiceAvailable(ctx,b,false),
        receiptTotal: typeof b.invoiceSnapshot?.total === "number" ? b.invoiceSnapshot.total : undefined,
        priceAdjustmentDocuments: await confirmedPriceAdjustmentInvoiceSummaries(ctx,b,account),
        returnStatementIssuedAt:b.returnStatement?.issuedAt,
        hasPayment: !!b.stripePaymentIntentId || ["confirmed", "active", "returned"].includes(b.status),
        lateFeeAmount: b.lateFeeAmount ?? 0,
        lateFeeStatus: b.lateFeeStatus ?? null,
        currency: b.currency ?? "GBP",
        fulfilment: b.fulfilment,
        address: handoverReady && !laterPickupBlocked(laterPickupStatus) ? b.address ?? null : null,
        pickupTime: b.pickupTime ?? null,
        returnTime: b.returnTime ?? null,
        verificationNote: renterVerificationNote(b.verificationNote, b.idVerifyStatus, b.diditProviderPendingRevision != null),
        verificationWindowClosed: lateApprovalBlocked || verificationNoticeBlocked(b) || verificationWindowClosed(b, cancellationAssessedAt),
        noHandoverClosurePending: b.status === "pending_verification" && b.noHandoverClosureFence != null,
        verificationArchiveReady,
        documentExpiresAt: b.documentExpiresAt ?? null,
        verificationChecks: documentProjection.checks,
        diditProviderPendingRevision: documentProjection.pendingRevision,
        verificationRetryPending: diditRenterRetryPending(b),
        idVerificationSource: b.idVerificationSource ?? null,
        verificationProvider: b.verificationProvider ?? null,
        cancellationPending: !!b.cancellationDecision && b.status !== "cancelled",
        returnPending: !!b.returnDecision && b.status !== "returned",
        requiresDroneLicence: await requiresDroneLicence(ctx, b),
        droneLicenceStatus: await droneLicenceStatusForRental(ctx, b),
        reviewed: reviewed.has(String(b._id)),
        firstSlug: lines[0]?.slug ?? null,
        lineItemsComplete,
        start: starts.length ? Math.min(...starts) : null,
        end: ends.length ? Math.max(...ends) : null,
        at: b._creationTime,
        deliveryLegs: b.deliveryLegs ?? null,
      });
    }
    return out;
}
export const myBookingsPage=query({args:{token:v.string(),readAttempt:v.optional(v.number()),paginationOpts:paginationOptsValidator},handler:async(ctx,{token,paginationOpts})=>{
 if (!Number.isInteger(paginationOpts.numItems) || paginationOpts.numItems < 1) throw Error("Invalid rental page size");
 const a:any=await resolve(ctx,token);if(!a)return {page:[],isDone:true,continueCursor:""};
 const linked = stream(ctx.db, schema).query("bookings").withIndex("by_account", q => q.eq("accountId", a._id)).order("desc");
 const legacy = stream(ctx.db, schema).query("bookings").withIndex("by_account_guestEmail", q => q.eq("accountId", undefined).eq("guestEmail", a.email)).order("desc");
 const page = await mergedStream(await hasUniqueVerifiedRentalEmail(ctx,a)?[linked, legacy]:[linked], ["_creationTime"]).paginate({...paginationOpts, numItems:Math.min(50,paginationOpts.numItems), maximumRowsRead:100});
 return {...page,page:await enrichBookings(ctx,page.page.filter(booking => belongsToRentalAccount(booking,a)),a)};
}});

// ── account management: change password / delete ─────────────────
export const _authFor = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const s = await ctx.db
      .query("sessions")
      .withIndex("by_token", (q) => q.eq("token", token))
      .first();
    if (!s||(s.expiresAt!=null&&s.expiresAt<=Date.now())) return null;
    const a: any = await ctx.db.get(s.accountId);
    if (!a||a.blockedAt!=null||a.emailVerificationRequired===true) return null;
    return { accountId: a._id, salt: a.salt, hash: a.hash, emailVerified:!!a.emailVerifiedAt||!!a.googleId };
  },
});

export const _setPassword = internalMutation({
  args: { accountId: v.id("accounts"), salt: v.string(), hash: v.string() },
  handler: async (ctx, { accountId, salt, hash }) => {
    await ctx.db.patch(accountId, { salt, hash, passwordSignInWindowStartedAt: undefined, passwordSignInAttemptCount: undefined });
  },
});

export const changePassword = action({
  args: { token: v.string(), oldPassword: v.string(), newPassword: v.string() },
  handler: async (ctx, { token, oldPassword, newPassword }) => {
    if (newPassword.length < 8 || newPassword.length > 256) throw new Error("New password must be 8 to 256 characters.");
    const a: any = await ctx.runQuery(internal.accounts._authFor, { token });
    if (!a) throw new Error("unauthorized");
    if(a.hash&&a.salt){const oldHash = await pbkdf2(oldPassword,a.salt);if(oldHash!==a.hash)throw new Error("Current password is incorrect.");}
    else if(!a.emailVerified)throw Error("Verify your email before setting a password.");
    const salt = randomHex(16);
    const hash = await pbkdf2(newPassword, salt);
    await ctx.runMutation(internal.accounts._setPassword, { accountId: a.accountId, salt, hash });
    return { ok: true };
  },
});

export const deleteAccount = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const a: any = await resolve(ctx, token);
    if (!a) throw new Error("unauthorized");
    if (a.stripeSubscriptionId) throw new Error("Please contact the team to request deletion. Your subscription needs to be checked and cancelled first so billing does not continue.");
    if (a.membershipActive) throw new Error("Please contact the team to request deletion so we can review your membership and account records.");
    if (a.lastRestrictedAt != null || a.identitySafetyRetentionAt != null) throw new Error("Please contact the team to request deletion so we can review your account records.");
    const [booking, guestBooking, archive, credit, thread, rentalCase, attachment, adminNote, adminChange] = await Promise.all([
      ctx.db.query("bookings").withIndex("by_account", q => q.eq("accountId", a._id)).first(),
      ctx.db.query("bookings").withIndex("by_guestEmail_status", q => q.eq("guestEmail", a.email.trim().toLowerCase())).first(),
      ctx.db.query("verification_archives").withIndex("by_account", q => q.eq("accountId", a._id)).first(),
      ctx.db.query("credits").withIndex("by_account", q => q.eq("accountId", a._id)).first(),
      ctx.db.query("chat_threads").withIndex("by_account_updated", q => q.eq("accountId", a._id)).first(),
      ctx.db.query("rental_damage_cases").withIndex("by_account", q => q.eq("accountId", a._id)).first(),
      ctx.db.query("chat_attachment_attempts").withIndex("by_account_created", q => q.eq("accountId", a._id)).first(),
      ctx.db.query("account_admin_notes").withIndex("by_account", q => q.eq("accountId", a._id)).first(),
      ctx.db.query("account_admin_changes").withIndex("by_account", q => q.eq("accountId", a._id)).first(),
    ]);
    if (booking || guestBooking || archive || credit || thread || rentalCase || attachment || adminNote || adminChange || a.stripeCustomerId) throw new Error("Please contact the team to request deletion. We'll review your rental and billing records and any applicable retention requirements.");
    const pendingAvatar = await ctx.db.query("avatar_upload_ledger").withIndex("by_account", q => q.eq("accountId", a._id)).first();
    if (pendingAvatar) throw new Error("Your photo is still being processed. Please try again later, or contact the team to request deletion.");
    if (a.avatarStorageId && a.avatarStorageId === a.avatarOwnedStorageId) {
      const [current, owned] = await Promise.all([
        ctx.db.query("accounts").withIndex("by_avatar", q => q.eq("avatarStorageId", a.avatarStorageId)).take(2),
        ctx.db.query("accounts").withIndex("by_owned_avatar", q => q.eq("avatarOwnedStorageId", a.avatarStorageId)).take(2),
      ]);
      if ([...current, ...owned].some(account => account._id !== a._id)) throw new Error("Please contact the team to request deletion so we can safely review your profile photo.");
    }
    const [sessions, links, devices, basketRevisions] = await Promise.all([
      ctx.db.query("sessions").withIndex("by_account", q => q.eq("accountId", a._id)).take(101),
      ctx.db.query("account_access_links").withIndex("by_account", q => q.eq("accountId", a._id)).take(101),
      ctx.db.query("renter_push_subscriptions").withIndex("by_account_enabled", q => q.eq("accountId", a._id)).take(101),
      ctx.db.query("account_basket_revisions").withIndex("by_account", q => q.eq("accountId", a._id)).take(2),
    ]);
    if (sessions.length > 100 || links.length > 100 || devices.length > 100 || basketRevisions.length > 1) throw new Error("Please contact the team to request deletion so we can safely review your account.");
    for (const device of devices) await ctx.db.delete(device._id);
    for (const session of sessions) await ctx.db.delete(session._id);
    for (const link of links) await ctx.db.delete(link._id);
    for (const basketRevision of basketRevisions) await ctx.db.delete(basketRevision._id);
    if (a.avatarStorageId && a.avatarStorageId === a.avatarOwnedStorageId) await deletePrivateFile(ctx, a.avatarStorageId);
    await ctx.db.delete(a._id);
    return { ok: true };
  },
});

/** Every account with a Stripe subscription — drives the membership reconcile cron. */
export const _listSubscribers = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("accounts").collect();
    return rows
      .filter((a) => !!a.stripeSubscriptionId)
      .map((a) => ({
        accountId: a._id,
        email: a.email,
        subscriptionId: a.stripeSubscriptionId as string,
        membershipActive: membershipActiveNow(a),
        membershipTier: a.membershipTier ?? null,
      }));
  },
});

/** Reconcile one account's membership to the REAL Stripe subscription state (cron). */
export const _applyMembershipReconcile = internalMutation({
  args: { accountId: v.id("accounts"), subscriptionId: v.string(), active: v.boolean(), tier: v.optional(v.string()) },
  handler: async (ctx, { accountId, subscriptionId, active, tier }) => {
    const account = await ctx.db.get(accountId);
    if (!account || account.stripeSubscriptionId !== subscriptionId) return false;
    const patch: Record<string, unknown> = { membershipActive: active, ...(!active ? { membershipStatus: "provider_missing", membershipPaidThrough: undefined } : {}) };
    if (tier) patch.membershipTier = tier;
    await ctx.db.patch(accountId, patch);
    return true;
  },
});

/** Set membership active/tier for the account tied to a Stripe subscription id (webhook
 *  customer.subscription.updated/deleted). No-op if no account carries that subscription yet. */
export const _setMembershipBySubscription = internalMutation({
  args: { subscriptionId: v.string(), active: v.boolean(), tier: v.optional(v.string()) },
  handler: async (ctx, { subscriptionId, active, tier }) => {
    const a = await ctx.db
      .query("accounts")
      .withIndex("by_subscription", (q) => q.eq("stripeSubscriptionId", subscriptionId))
      .first();
    if (!a) return;
    const patch: Record<string, unknown> = { membershipActive: active };
    if (tier) patch.membershipTier = tier;
    await ctx.db.patch(a._id, patch);
  },
});

export const _setStripeCustomer = internalMutation({
  args: { email: v.string(), customerId: v.string() },
  handler: async (ctx, { email, customerId }) => {
    const a = await ctx.db
      .query("accounts")
      .withIndex("by_email", (q) => q.eq("email", email.trim().toLowerCase()))
      .first();
    if (a) await ctx.db.patch(a._id, { stripeCustomerId: customerId });
  },
});

/** Checkout recovery binds by permanent account ID, without overwriting a
 * newer concurrent customer or relinking an existing subscription. */
export const _bindCheckoutCustomer = internalMutation({
  args: {accountId:v.id("accounts"),customerId:v.string(),expectedCustomerId:v.optional(v.string())},
  handler: async(ctx,{accountId,customerId,expectedCustomerId})=>{
    const account=await ctx.db.get(accountId);
    if(!account||account.blockedAt!=null)throw new ConvexError({code:"BILLING_ACCOUNT_UNAVAILABLE",message:"Please sign in again before paying."});
    if(account.stripeCustomerId===customerId)return;
    if(account.stripeCustomerId!==expectedCustomerId||account.stripeSubscriptionId)
      throw new ConvexError({code:"BILLING_ACCOUNT_CHANGED",message:"Your billing account changed. Please retry checkout."});
    await ctx.db.patch(accountId,{stripeCustomerId:customerId});
  },
});

/** Acknowledgement is authenticated and persisted across devices. */
export const acknowledgeLoyalty = mutation({
  args:{token:v.string(),level:v.optional(v.number())},
  handler:async(ctx,{token,level})=>{
    const account=await resolve(ctx,token);
    if(!account)throw Error("Sign in to your account.");
    const progress=await loyaltyProgress(ctx,account);
    if(progress.completed===null)throw Error("Your reviewed rental history needs a check before claiming this Encore level.");
    const earned=level??progress.completed;
    if(!Number.isInteger(earned)||earned<1||earned>progress.completed)throw Error("Submit an honest review after a clean, settled rental before claiming this Encore level.");
    const celebrated=celebratedLoyaltyLevel(account);
    if(earned>celebrated)await ctx.db.patch(account._id,{loyaltyPolicyVersion:ENCORE_POLICY_VERSION,loyaltyLevel:progress.earnedLevel,loyaltyHistoricalLevel:progress.historicalLevel||undefined,loyaltyCelebratedLevel:earned,...(earned===3?{loyaltyUnlockedAt:account.loyaltyUnlockedAt??Date.now(),loyaltyCelebratedAt:Date.now()}:{})});
    return true;
  },
});
