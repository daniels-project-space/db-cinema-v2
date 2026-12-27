import { internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { accountForToken } from "./lib/rentalChat";
import { hasVerifiedRentalEmail, rentalsForAccount } from "./lib/rentalAccount";
import { bump } from "./rateLimit";
import { customerMemoryChannel } from "./lib/customerMemoryValidator";
import { hasValidPaidConfirmationTimestamp } from "../shared/renterRentalActionGate";
import {
  customerMemoryFacts, mergeCustomerMemory, normalizeCustomerEmail, MEMORY_TEXT_CHARS,
  type CustomerMemoryFacts, type CustomerMemorySignal, type CustomerProfileRecord,
} from "../shared/customerMemory";

/**
 * Shared internal customer memory for every Gaffer channel.
 *
 * Scoping rules (enforced here, not by callers):
 * - Account-keyed profiles are read only for an authenticated session token
 *   (`mine`) or a server-verified account id (internal functions).
 * - Email-keyed lead profiles (phone/voice leads with no account) are read only
 *   to personalise a reply that is emailed to that same address.
 * - Public functions return `CustomerMemoryFacts` only. Support notes are
 *   readable solely through the internal `adminProfile` query.
 */
type Target = { accountId?: Id<"accounts">; email?: string };
type Ctx = QueryCtx | MutationCtx;
type ProfileRow = Doc<"customer_profiles">;

const SELF_SERVE_CHANNELS = v.union(v.literal("website_chat"), v.literal("voice_web"), v.literal("kit_assembly"));
const fulfilment = v.optional(v.union(v.literal("pickup"), v.literal("delivery")));

async function profileRow(ctx: Ctx, target: Target): Promise<ProfileRow | null> {
  if (target.accountId) {
    return await ctx.db.query("customer_profiles").withIndex("by_account", q => q.eq("accountId", target.accountId)).first();
  }
  const email = normalizeCustomerEmail(target.email);
  if (!email) return null;
  const rows = await ctx.db.query("customer_profiles").withIndex("by_email", q => q.eq("email", email)).take(5);
  return rows.find(row => row.accountId === undefined) ?? null;
}

function toRecord(row: ProfileRow | null): CustomerProfileRecord | null {
  if (!row) return null;
  const { _id, _creationTime, accountId: _account, email: _email, ...record } = row;
  return record;
}

/** Paid rental history for the account: the only source of rental count and past gear. */
async function rentalHistory(ctx: Ctx, accountId: Id<"accounts">) {
  const account: any = await ctx.db.get(accountId);
  if (!account || account.blockedAt != null) return null;
  const bookings: any[] = await rentalsForAccount(ctx, account, 25);
  const paid = bookings.filter(booking => booking.status !== "cancelled" && hasValidPaidConfirmationTimestamp(booking));
  const pastGear = paid.flatMap(booking => (Array.isArray(booking.lineItems) ? booking.lineItems : []).map((line: any) => String(line?.title ?? "")));
  return { rentalCount: paid.length, pastGear };
}

export async function recordCustomerSignal(ctx: MutationCtx, target: Target, signal: CustomerMemorySignal) {
  const email = target.accountId ? undefined : normalizeCustomerEmail(target.email) ?? undefined;
  if (!target.accountId && !email) return null;
  const history = target.accountId ? await rentalHistory(ctx, target.accountId) : null;
  if (target.accountId && !history) return null;
  const existing = await profileRow(ctx, target);
  const now = Date.now();
  const merged = mergeCustomerMemory(toRecord(existing), {
    ...signal,
    text: signal.text?.slice(0, MEMORY_TEXT_CHARS),
    ...(history ? { rentalCount: history.rentalCount, pastGear: history.pastGear } : {}),
  }, now);
  if (existing) {
    await ctx.db.patch(existing._id, merged);
    return existing._id;
  }
  return await ctx.db.insert("customer_profiles", { ...merged, ...(target.accountId ? { accountId: target.accountId } : { email }) });
}

export async function customerFactsForAccount(ctx: Ctx, accountId: Id<"accounts">): Promise<CustomerMemoryFacts | null> {
  return customerMemoryFacts(toRecord(await profileRow(ctx, { accountId })));
}

/** Server-verified account (rental chat Gaffer, verified email threads). */
export const profileForAccount = internalQuery({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, { accountId }) => customerFactsForAccount(ctx, accountId),
});

/** Admin-only: the full record including scrubbed support notes. Never exposed publicly. */
export const adminProfile = internalQuery({
  args: { accountId: v.optional(v.id("accounts")), email: v.optional(v.string()) },
  handler: async (ctx, target) => toRecord(await profileRow(ctx, target)),
});

export const recordSignal = internalMutation({
  args: {
    accountId: v.optional(v.id("accounts")),
    email: v.optional(v.string()),
    channel: customerMemoryChannel,
    text: v.optional(v.string()),
    gearTitles: v.optional(v.array(v.string())),
    fulfilment,
    supportNote: v.optional(v.string()),
  },
  handler: async (ctx, { accountId, email, ...signal }) => {
    await recordCustomerSignal(ctx, { accountId, email }, { ...signal, gearTitles: signal.gearTitles?.slice(0, 20) });
    return null;
  },
});

/** The signed-in renter's own customer-safe memory (website chat, web voice, kit assembly). */
export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account: any = await accountForToken(ctx, token);
    return account ? await customerFactsForAccount(ctx, account._id) : null;
  },
});

/** Self-serve channels record their own signals for the session's account only. */
export const recordMine = mutation({
  args: { token: v.string(), channel: SELF_SERVE_CHANNELS, text: v.optional(v.string()), gearTitles: v.optional(v.array(v.string())), fulfilment },
  handler: async (ctx, { token, ...signal }) => {
    const account: any = await accountForToken(ctx, token);
    if (!account) return { ok: false as const };
    if (!(await bump(ctx, `customer-memory:${account._id}`, 30, 60_000)).allowed) return { ok: false as const };
    await recordCustomerSignal(ctx, { accountId: account._id }, { ...signal, gearTitles: signal.gearTitles?.slice(0, 20) });
    return { ok: true as const };
  },
});

/**
 * Voice follow-up emails: memory for the address the reply is emailed to.
 * A verified account with that address wins; otherwise its own lead profile.
 */
export const voiceFollowUpMemory = query({
  args: { secret: v.string(), email: v.string() },
  handler: async (ctx, { secret, email }) => {
    if (!process.env.VOICE_WEBHOOK_SECRET || secret !== process.env.VOICE_WEBHOOK_SECRET) throw new Error("Unauthorized voice memory read.");
    const normalized = normalizeCustomerEmail(email);
    if (!normalized) return null;
    const accounts = await ctx.db.query("accounts").withIndex("by_email", q => q.eq("email", normalized)).take(3);
    const verified = accounts.filter((account: any) => account.blockedAt == null && hasVerifiedRentalEmail(account));
    if (verified.length > 1) return null;
    if (verified.length === 1) return await customerFactsForAccount(ctx, verified[0]._id);
    return customerMemoryFacts(toRecord(await profileRow(ctx, { email: normalized })));
  },
});
