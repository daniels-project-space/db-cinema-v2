import { hasValidPaidCheckoutTimestamp } from "../../shared/renterRentalActionGate";

/** Permanent rental ownership, with email compatibility for older bookings. */
export function belongsToRentalAccount(booking: any, account: any): boolean {
  return !!booking && !!account && (booking.accountId
    ? booking.accountId === account._id && (booking.accountAccessRequired !== true || Number.isSafeInteger(booking.accountAccessEmailVerifiedAt) && booking.accountAccessEmailVerifiedAt > 0 && booking.accountAccessEmailVerifiedAt <= Date.now())
    : booking.accountAccessRequired !== true && hasVerifiedRentalEmail(account) && !!booking.guestEmail && booking.guestEmail.trim().toLowerCase() === account.email.trim().toLowerCase());
}

export function hasVerifiedRentalEmail(account: any): boolean {
  return !!account && Number.isSafeInteger(account.emailVerifiedAt) && account.emailVerifiedAt > 0 && account.emailVerifiedAt <= Date.now() && account.emailVerificationRequired !== true && typeof account.email === "string" && !!account.email.trim();
}

export async function hasUniqueVerifiedRentalEmail(ctx: any, account: any): Promise<boolean> {
  if (!hasVerifiedRentalEmail(account)) return false;
  const email = account.email.trim().toLowerCase();
  if (account.email !== email || account.normalizedEmail !== email) return false;
  const migration = await ctx.db.query("normalized_account_email_migrations").withIndex("by_key", (q: any) => q.eq("key", "accounts-v1")).take(2);
  if (migration.length !== 1 || !migration[0].complete) return false;
  const accounts = await ctx.db.query("accounts").withIndex("by_normalized_email", (q: any) => q.eq("normalizedEmail", email)).take(2);
  return accounts.length === 1 && accounts[0]._id === account._id;
}

export async function rentalOwnedByAccount(ctx: any, booking: any, account: any): Promise<boolean> {
  return belongsToRentalAccount(booking, account) && (!!booking.accountId || await hasUniqueVerifiedRentalEmail(ctx, account));
}

export async function accountForRental(ctx: any, booking: any) {
  if (!booking) return null;
  if (booking.accountId) {
    const account = await ctx.db.get(booking.accountId);
    return belongsToRentalAccount(booking, account) ? account : null;
  }
  const accounts = await ctx.db.query("accounts")
    .withIndex("by_normalized_email", (q: any) => q.eq("normalizedEmail", (booking.guestEmail ?? "").trim().toLowerCase())).take(2);
  const account = accounts.length === 1 ? accounts[0] : null;
  return belongsToRentalAccount(booking, account) && await hasUniqueVerifiedRentalEmail(ctx, account) ? account : null;
}

export function attestedCheckoutRecipient(booking:any) {
  if(!booking||booking.accountAccessRequired!==true||!hasValidPaidCheckoutTimestamp(booking)||!booking.stripeCheckoutSessionId||!['paid','no_payment_required'].includes(booking.checkoutPaymentStatus??'')||!booking.paidCheckoutRecipientEmail||booking.checkoutRecipientEmail!==booking.paidCheckoutRecipientEmail||booking.guestEmail?.trim().toLowerCase()!==booking.paidCheckoutRecipientEmail)return null;
  if(!Number.isSafeInteger(booking.checkoutExpectedAmountPence)||!Number.isSafeInteger(booking.checkoutPaymentAmountPence)||booking.checkoutPaymentAmountPence!==booking.checkoutExpectedAmountPence||booking.checkoutPaymentCurrency?.toUpperCase()!==(booking.currency??'GBP').toUpperCase()||(booking.checkoutPaymentStatus==='paid'&&(!booking.stripePaymentIntentId||booking.checkoutPaymentAmountPence<=0))||(booking.checkoutPaymentStatus==='no_payment_required'&&(booking.checkoutPaymentAmountPence!==0||booking.stripePaymentIntentId)))return null;
  return booking.paidCheckoutRecipientEmail;
}
export function paidCheckoutRecipient(booking:any) {
  return booking?.status === "pending_verification" ? attestedCheckoutRecipient(booking) : null;
}
export async function paidVerificationRecipient(ctx:any, booking:any) {
  if(!paidCheckoutRecipient(booking)||!booking.accountId)return null;
  const account=await ctx.db.get(booking.accountId);
  return account&&account.blockedAt==null&&account.email?.trim().toLowerCase()===booking.paidCheckoutRecipientEmail?booking.paidCheckoutRecipientEmail:null;
}

export async function rentalsForAccount(ctx: any, account: any, limit: number) {
  const [linked, legacy] = await Promise.all([
    ctx.db.query("bookings").withIndex("by_account", (q: any) => q.eq("accountId", account._id)).order("desc").take(limit),
    await hasUniqueVerifiedRentalEmail(ctx, account) ? ctx.db.query("bookings").withIndex("by_guestEmail", (q: any) => q.eq("guestEmail", account.email))
      .filter((q: any) => q.and(q.eq(q.field("accountId"), undefined), q.neq(q.field("accountAccessRequired"), true))).order("desc").take(limit) : Promise.resolve([]),
  ]);
  return [...linked.filter((booking: any) => belongsToRentalAccount(booking, account)), ...legacy].sort((a: any,b: any) => b._creationTime-a._creationTime).slice(0,limit);
}
