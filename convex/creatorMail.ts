"use node";
/**
 * DCW-45 Creators Program — branded transactional email dispatcher.
 * Every message carries the canonical Instagram link from REVIEW_SOCIAL.
 */
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { sendMail } from "./lib/mailer";
import { REVIEW_SOCIAL } from "../shared/reviewPrize";
import {
  CREATOR_AFFILIATE_MAX_USES,
  CREATOR_AFFILIATE_PERCENT,
  CREATOR_POSTS_REQUIRED,
} from "../shared/creatorProgram";

const SITE = "https://dbcinemarentals.com";
const HUB = `${SITE}/creators/hub`;

const esc = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

const footer = `<p style="margin-top:24px;font-size:13px;color:#8a8a8a">Follow the work on Instagram: <a href="${REVIEW_SOCIAL.url}">@${REVIEW_SOCIAL.handle}</a></p>`;

function wrap(title: string, body: string): string {
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#f5f5f5;background:#0b0b0b;padding:24px;border-radius:16px"><h2 style="margin:0 0 12px;font-size:20px;color:#fbbf24">${esc(title)}</h2>${body}${footer}</div>`;
}

export type CreatorMailContent = { subject: string; html: string; text: string };

/** Build the subject/html/text for one queued creator email. */
export function buildCreatorMail(kind: string, payload: any): CreatorMailContent {
  const p = payload ?? {};
  const instagramLine = `Follow DB Cinema Rentals on Instagram: ${REVIEW_SOCIAL.url}`;
  switch (kind) {
    case "application_received":
      return {
        subject: "We've received your Creators Program application · DB Cinema Rentals",
        html: wrap(
          "Application received",
          `<p>Thanks for applying to the DB Cinema Rentals Creators Program${p.handle ? ` with @${esc(p.handle)}` : ""}. Our team reviews every application by hand — we'll email you as soon as there's a decision.</p><p><a href="${SITE}/creators">Creators Program</a></p>`,
        ),
        text: `Thanks for applying to the DB Cinema Rentals Creators Program. We review every application by hand and will email you with a decision.\n${instagramLine}`,
      };
    case "approved":
      return {
        subject: "You're in — DB Cinema Rentals Creators Program",
        html: wrap(
          "You're approved",
          `<p>Your creator badge: <strong>${esc(p.badge ?? "Creator")}</strong>.</p>` +
            `<p>Your affiliate code is <strong>${esc(p.affiliateCode ?? "")}</strong> — ${CREATOR_AFFILIATE_PERCENT}% off for your audience, capped at ${CREATOR_AFFILIATE_MAX_USES} total uses, first come first served.</p>` +
            `<p>Share this link: <a href="${esc(p.affiliateLink ?? "")}">${esc(p.affiliateLink ?? "")}</a></p>` +
            `<p>Post ${CREATOR_POSTS_REQUIRED} DB Cinema Rentals posts per month tagging @dbcinemarentals to unlock your discount for the following month.</p>` +
            `<p><a href="${HUB}">Open your creator hub</a></p>`,
        ),
        text: `You're approved for the DB Cinema Rentals Creators Program. Badge: ${p.badge ?? "Creator"}. Affiliate code: ${p.affiliateCode ?? ""} (${CREATOR_AFFILIATE_PERCENT}% off, max ${CREATOR_AFFILIATE_MAX_USES} uses). Link: ${p.affiliateLink ?? ""}. Post ${CREATOR_POSTS_REQUIRED} posts per month tagging @dbcinemarentals. Hub: ${HUB}\n${instagramLine}`,
      };
    case "post_verified":
      return {
        subject: `Post verified (${p.count ?? 0}/${p.required ?? CREATOR_POSTS_REQUIRED}) · DB Cinema Rentals Creators`,
        html: wrap(
          "Post verified",
          `<p>One of your posts passed verification — you're at <strong>${esc(p.count ?? 0)} / ${esc(p.required ?? CREATOR_POSTS_REQUIRED)}</strong> for ${esc(p.month ?? "this month")}.</p><p><a href="${HUB}">Open your creator hub</a></p>`,
        ),
        text: `Post verified — ${p.count ?? 0}/${p.required ?? CREATOR_POSTS_REQUIRED} for ${p.month ?? "this month"}. Hub: ${HUB}\n${instagramLine}`,
      };
    case "post_rejected":
      return {
        subject: "A post needs attention · DB Cinema Rentals Creators",
        html: wrap(
          "Post not verified",
          `<p>We couldn't verify one of your submitted posts.</p><p><strong>Reason:</strong> ${esc(p.reason ?? "It didn't meet the program rules.")}</p><p>You can submit a replacement post from your creator hub.</p><p><a href="${HUB}">Open your creator hub</a></p>`,
        ),
        text: `We couldn't verify one of your submitted posts. Reason: ${p.reason ?? "It didn't meet the program rules."}. Submit a replacement from ${HUB}\n${instagramLine}`,
      };
    case "milestone":
      return {
        subject: "5/5 posts verified — your discount unlocks next month · DB Cinema Rentals",
        html: wrap(
          "Milestone unlocked",
          `<p>You've completed ${CREATOR_POSTS_REQUIRED} verified posts for ${esc(p.month ?? "this month")}. Your creator discount activates automatically on the 1st of ${esc(p.activatesOn ?? "next month")}.</p><p>Keep your posts live — automated 24h and 72h checks run on every verified post.</p><p><a href="${HUB}">Open your creator hub</a></p>`,
        ),
        text: `You've completed ${CREATOR_POSTS_REQUIRED} verified posts for ${p.month ?? "this month"}. Your discount activates on the 1st of ${p.activatesOn ?? "next month"}. Keep your posts live. Hub: ${HUB}\n${instagramLine}`,
      };
    case "takedown":
      return {
        subject: "A verified post was taken down · DB Cinema Rentals Creators",
        html: wrap(
          "Post taken down",
          `<p>One of your verified posts${p.url ? ` (<a href="${esc(p.url)}">link</a>)` : ""} is no longer live.</p><p>Your creator benefit is paused for this cycle (${esc(p.benefitMonth ?? "this month")}) and resets on the 1st of next month.</p><p><a href="${HUB}">Open your creator hub</a></p>`,
        ),
        text: `A verified post${p.url ? ` (${p.url})` : ""} is no longer live. Your creator benefit is paused for ${p.benefitMonth ?? "this cycle"} and resets on the 1st of next month. Hub: ${HUB}\n${instagramLine}`,
      };
    case "monthly_reset":
      return {
        subject: "Your creator month has reset · DB Cinema Rentals",
        html: wrap(
          "New month, fresh 5 posts",
          `<p>A new month has started. Submit ${CREATOR_POSTS_REQUIRED} fresh DB Cinema Rentals posts tagging @dbcinemarentals to unlock next month's discount.</p><p><a href="${HUB}">Open your creator hub</a></p>`,
        ),
        text: `A new month has started. Submit ${CREATOR_POSTS_REQUIRED} fresh posts tagging @dbcinemarentals to unlock next month's discount. Hub: ${HUB}\n${instagramLine}`,
      };
    default:
      return {
        subject: "DB Cinema Rentals Creators Program",
        html: wrap("Creators Program", `<p>There's an update on your Creators Program account.</p><p><a href="${HUB}">Open your creator hub</a></p>`),
        text: `There's an update on your Creators Program account. Hub: ${HUB}\n${instagramLine}`,
      };
  }
}

export const processDue = internalAction({
  args: {},
  handler: async (ctx): Promise<{ sent: number }> => {
    const ids: any[] = await ctx.runQuery(internal.creatorMailState.pendingMail, {});
    let sent = 0;
    for (const id of ids) {
      const mail: any = await ctx.runMutation(internal.creatorMailState.claimMail, { id });
      if (!mail) continue;
      const content = buildCreatorMail(mail.kind, mail.payload);
      let ok = false;
      try {
        ok = await sendMail(ctx, {
          deliveryKey: `creator:${mail.dedupeKey}`,
          to: mail.to,
          subject: content.subject,
          html: content.html,
          text: content.text,
        });
      } catch {
        ok = false;
      }
      await ctx.runMutation(internal.creatorMailState.finishMail, { id: mail.id, sent: ok });
      if (ok) sent += 1;
    }
    return { sent };
  },
});
