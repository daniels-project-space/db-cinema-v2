import { accountForToken } from "./lib/rentalChat";
import { action, internalMutation, internalQuery, mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { bump } from "./rateLimit";

/**
 * Written follow-ups from a Gaffer voice call.
 *
 * A call is gone the moment it ends — the customer has no reference, no quote,
 * nothing to reply to. Anything Gaffer can't finish on the phone gets put in
 * writing here, addressed so that a reply comes back into the same thread
 * rather than landing as an orphan in the owner's inbox.
 *
 * Browser follow-ups require an authenticated, email-verified account and
 * may only be sent to that account's verified address.
 */

/** Conservative: no display names, no quoted locals, no spaces. */
const EMAIL_RE = /^[^\s@,;:<>"'\\]+@[^\s@.,;:<>"'\\]+\.[a-z]{2,}$/i;

export function isEmail(s: string): boolean {
  const e = String(s ?? "").trim();
  return e.length <= 254 && EMAIL_RE.test(e);
}

/** Per-address cap, so one caller can't be used to mail-bomb someone. */
export const _checkRate = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const perAddress = await bump(ctx, `followup:${email.toLowerCase()}`, 3, 60 * 60 * 1000);
    const global = await bump(ctx, "followup:all", 60, 60 * 60 * 1000);
    return { allowed: perAddress.allowed && global.allowed };
  },
});

export const _byReplyKey = internalQuery({
  args: { replyKey: v.string() },
  handler: async (ctx, { replyKey }) =>
    await ctx.db
      .query("gaffer_follow_ups")
      .withIndex("by_replyKey", (q) => q.eq("replyKey", replyKey))
      .first(),
});

export const _verifiedRecipient = internalQuery({
  args: { token: v.string(), email: v.string() },
  handler: async (ctx, { token, email }) => {
    const account = await accountForToken(ctx, token, true);
    return account && Number.isFinite(account.emailVerifiedAt) && account.emailVerifiedAt > 0 &&
      !account.emailVerificationRequired && account.email.trim().toLowerCase() === email.trim().toLowerCase() ? account._id : null;
  },
});

export const send = action({
  args: {
    token: v.optional(v.string()),
    requestKey: v.string(),
    email: v.string(),
    name: v.optional(v.string()),
    summary: v.string(),
    subject: v.optional(v.string()),
  },
  handler: async (ctx, { token, requestKey, email, name, summary, subject }): Promise<string> => {
    const to = String(email ?? "").trim();
    if (!isEmail(to)) return `That email address doesn't look right — can you say it again?`;

    const accountId = token ? await ctx.runQuery(internal.followUp._verifiedRecipient, { token, email: to }) : null;
    if (!token || !accountId)
      return "Please sign in with a verified email address to receive a call follow-up, or contact the team using the contact form.";
    if (!/^[a-f0-9]{24}$/.test(requestKey)) return "I couldn't safely identify this email request. Please try again.";

    const text = String(summary ?? "").trim();
    if (!text) return "I need something to put in the email first.";
    if (text.length > 4000) return "That's too long to send — shorten it.";

    const rate: { allowed: boolean } = await ctx.runMutation(internal.followUp._checkRate, { email: to });
    if (!rate.allowed) return "I can't send another email just now. Please use the contact form to reach the team.";

    const replyKey = requestKey;
    const subj = String(subject ?? "").trim() || "Following up on your call with Db Cinema Rentals";

    const delivered: any = await ctx.runAction(internal.emailInbox.sendGafferFollowUp, {
      email: to,
      name: name ?? "",
      subject: subj,
      text,
      replyKey,
      auth: { token, accountId },
    });
    if (delivered?.authorizationExpired) return "Your email authorization changed before sending. Please sign in again and retry.";
    if (delivered?.humanRequested) return "A team member is handling this conversation, so I haven't sent another follow-up.";
    if (delivered?.uncertain) return "The email may have reached them, so I won’t send a duplicate. Our team needs to check delivery first.";
    if (delivered?.rejected) return "The email provider did not accept the message. Please try again shortly.";
    if (!delivered?.ok) return "The follow-up is already being sent. Give it a moment before trying again.";
    try {
      await ctx.runAction(internal.notify.gafferFollowUpSentAlert, { to, summary: text });
    } catch { /* the durable email conversation is already saved */ }

    return `Sent it to ${to} — they can reply straight to that email and it comes back to us.`;
  },
});

export const sendVoice = action({
  args: { secret:v.string(), email:v.string(), name:v.string(), summary:v.string(), subject:v.string(), requestKey:v.string() },
  handler: async (ctx, {secret,email,name,summary,subject,requestKey}): Promise<{ok:boolean;rateLimited?:boolean;duplicate?:boolean;busy?:boolean;uncertain?:boolean;humanRequested?:boolean;rejected?:boolean}> => {
    const expected=process.env.VOICE_WEBHOOK_SECRET;
    if (!expected || secret !== expected) throw Error("Unauthorized voice follow-up.");
    const to=email.trim().toLowerCase(), text=summary.trim();
    if (!isEmail(to) || !text || text.length>12000 || !/^[a-f0-9]{24}$/.test(requestKey) || name.length>120 || subject.length>500)
      throw Error("Invalid voice follow-up.");
    const rate=await ctx.runMutation(internal.followUp._checkRate,{email:to});
    if (!rate.allowed) return {ok:false,rateLimited:true};
    return await ctx.runAction(internal.emailInbox.sendGafferFollowUp,{
      email:to,name,subject,text,replyKey:requestKey,
    });
  },
});

/**
 * Inbound customer reply, matched back to its thread.
 *
 * Public because the mail webhook reaches it over HTTP, so it carries its own
 * secret check rather than trusting the Next route in front of it — otherwise
 * anyone who knows the deployment URL could inject messages into a customer's
 * chat thread.
 */
export const resolveInbound = mutation({
  args: {
    secret: v.string(),
    replyKey: v.string(),
    email: v.string(),
  },
  handler: async (ctx, { secret, replyKey, email }) => {
    const expected = process.env.INBOUND_EMAIL_SECRET;
    if (!expected || secret !== expected) throw new Error("unauthorized");
    const matches = await ctx.db
      .query("gaffer_follow_ups")
      .withIndex("by_replyKey", (q) => q.eq("replyKey", replyKey))
      .order("desc")
      .take(21);
    const normalizedEmail = email.trim().toLowerCase();
    const outbound = matches.filter((row) => row.direction === "out");
    const original = outbound[0];
    if (matches.length > 20 || outbound.length !== 1 || original.email.trim().toLowerCase() !== normalizedEmail) return { ok: false as const };

    // This verifies the plus-address token and sender only. The HTTP route then
    // sends every accepted reply through the same Gaffer/emailInbox pipeline as
    // ordinary inbound mail, so unregistered renters are not diverted to the
    // owner inbox and registered renters get one unified email/chat history.
    return {
      ok: true as const,
      original: {
        email: original.email,
        name: original.name,
        subject: original.subject,
        body: original.body,
        at: original.at,
      },
    };
  },
});

/** Link a follow-up thread to an account once the caller signs up. */
export const claimForAccount = mutation({
  args: { token: v.string(), email: v.string() },
  handler: async (ctx, { token, email }) => {
    const account = await accountForToken(ctx,token,true);
    if (!account || account.blockedAt!=null || account.emailVerificationRequired || !Number.isFinite(account.emailVerifiedAt) || account.emailVerifiedAt <= 0 || email.trim().toLowerCase()!==account.email.trim().toLowerCase()) return { ok: false };
    const candidates = await ctx.db.query("accounts").withIndex("by_email", q => q.eq("email", account.email.trim().toLowerCase())).order("desc").take(21);
    const verified = candidates.filter(candidate => candidate.blockedAt == null && !candidate.emailVerificationRequired && Number.isFinite(candidate.emailVerifiedAt) && candidate.emailVerifiedAt! > 0);
    if (candidates.length > 20 || verified.length !== 1 || verified[0]._id !== account._id) return { ok: false };
    const rows = await ctx.db
      .query("gaffer_follow_ups")
      .withIndex("by_email", (q) => q.eq("email", account.email.trim().toLowerCase()))
      .collect();
    for (const r of rows) if (!r.accountId) await ctx.db.patch(r._id, { accountId: account._id });
    return { ok: true, linked: rows.length };
  },
});
