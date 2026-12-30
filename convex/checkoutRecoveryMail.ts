"use node";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { preferredBusinessMailTransport, sendBusinessMailOnTransport } from "./lib/mailer";
import { v } from "convex/values";
import {rentalEmail} from "../shared/rentalEmail";
import { CHECKOUT_RECOVERY_CODE } from "../shared/checkoutRecovery";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";
export const processDue = internalAction({
  args: {},
  handler: async (ctx): Promise<{ sent: number }> => {
    if (!backgroundJobsEnabled()) return { sent: 0 };
    const due: any[] = await ctx.runQuery(internal.checkoutRecovery._due, {});
    let sent = 0;
    for (const row of due) {
      try {
      const preferredTransport=await preferredBusinessMailTransport(ctx);
      const claim: any = await ctx.runMutation(
        internal.checkoutRecovery._claim,
        { id: row._id, preferredTransport },
      );
      if (!claim) continue;
      if(!await ctx.runQuery(internal.checkoutRecovery._ready,{
        id:claim.id,
        leaseUntil:claim.leaseUntil,
        email:claim.email,
        stage:claim.stage,
        updatedAt:claim.updatedAt,
        emailFollowupConsentAt:claim.emailFollowupConsentAt,
        codeAvailable:claim.codeAvailable,
        transport:claim.transport,
      }))continue;
      const dispatch: any = await ctx.runMutation(internal.checkoutRecovery._beginDispatch,{
        id:claim.id,
        leaseUntil:claim.leaseUntil,
        email:claim.email,
        stage:claim.stage,
        updatedAt:claim.updatedAt,
        emailFollowupConsentAt:claim.emailFollowupConsentAt,
        codeAvailable:claim.codeAvailable,
        transport:claim.transport,
      });
      if(!dispatch)continue;
      const app = (process.env.APP_URL ?? "https://dbcinemarentals.com").replace(/\/+$/, "");
      const firstReminder=claim.stage === "day_one";
      let result: { sent: boolean; ambiguous?: boolean } = { sent: false, ambiguous: true };
      try {
        const guest = Boolean(claim.guestToken);
        const recoveryUrl = `${app}/plan?recovery=${encodeURIComponent(claim.id)}${guest ? `#guest=${encodeURIComponent(claim.guestToken)}` : ""}`;
        const delivery = await sendBusinessMailOnTransport(ctx,claim.transport??"resend",{
          deliveryKey:`dbc-checkout-recovery-${claim.id}-${claim.stage}-${claim.emailFollowupConsentAt}-${claim.updatedAt}`,
          to: claim.email,
          subject: firstReminder ? "Your DB Cinema kit is still saved" : "Still planning your rental kit?",
          html: rentalEmail({
            title:firstReminder ? "Your kit is still saved" : "Still planning your shoot?",
            preview:firstReminder ? "Your saved kit is ready when you are." : "Review your saved kit and current availability.",
            url:recoveryUrl,
            button:"Review my kit",
            body:firstReminder
              ? guest
                ? "<p>Your kit is ready when you are. Check current prices and availability before booking; equipment is not reserved.</p><p>This private link opens your saved kit without an account. You can turn off future reminders from that page.</p>"
                : "<p>Your saved kit is ready when you are. Check current prices and availability before you book; equipment is not reserved.</p><p>Sign in with the account you used to build the kit. You can turn off future reminders from this saved-kit page or in your kit drawer.</p>"
              : `<p>Your kit is still saved. If your plans have changed, you can update or clear it. Prices and availability are checked again before booking; equipment is not reserved.</p>${claim.codeAvailable ? `<p>Use code <strong>${CHECKOUT_RECOVERY_CODE.toUpperCase()}</strong> for 10% off eligible rental charges. It can be used once per email address.</p>` : ""}<p>This is the last reminder for this basket. You can turn off future reminders from the saved-kit page${guest ? "" : " or in your kit drawer"}.</p>`,
          }),
        });
        result={sent:delivery.sent,ambiguous:delivery.sent?false:delivery.failure.ambiguous};
      } catch {}
      await ctx.runMutation(internal.checkoutRecovery._finish, {
        id: claim.id,
        leaseUntil: claim.leaseUntil,
        sent: result.sent,
        ambiguous: Boolean(result.ambiguous),
        stage:claim.stage,
        email:claim.email,
        codeAvailable:claim.codeAvailable,
        updatedAt:claim.updatedAt,
        emailFollowupConsentAt:claim.emailFollowupConsentAt,
        dispatchStartedAt:dispatch.dispatchStartedAt,
      });
      if (result.sent) sent++;
      } catch {
        console.error("[checkout-recovery] A reminder could not be processed; continuing the batch.");
        try {
          await ctx.runMutation(internal.checkoutRecovery._deferFailedClaim, {
            id: row._id, dueAt: row.dueAt, updatedAt: row.updatedAt, ...(row.leaseUntil === undefined ? {} : { leaseUntil: row.leaseUntil }),
          });
        } catch {
          console.error("[checkout-recovery] Could not defer the failed reminder.");
        }
      }
    }
    return { sent };
  },
});

export const sendGuestConfirmation = internalAction({
  args: { id: v.id("checkout_recoveries") },
  handler: async (ctx, { id }) => {
    const preferredTransport=await preferredBusinessMailTransport(ctx);
    const claim: any = await ctx.runMutation(internal.checkoutRecovery._claimGuestConfirmation, { id,preferredTransport });
    if (!claim) return { sent: false };
    const ready = await ctx.runQuery(internal.checkoutRecovery._readyGuestConfirmation, { id: claim.id, email: claim.email, leaseUntil: claim.leaseUntil, consentAt: claim.consentAt });
    if (!ready || !process.env.APP_URL) {
      await ctx.runMutation(internal.checkoutRecovery._finishGuestConfirmation, { id: claim.id, leaseUntil: claim.leaseUntil, sent: false, ambiguous: false });
      return { sent: false };
    }
    const url = `${process.env.APP_URL.replace(/\/$/, "")}/plan?recovery=${encodeURIComponent(claim.id)}#guest=${encodeURIComponent(claim.token)}`;
    let result: { sent: boolean; ambiguous?: boolean } = { sent: false, ambiguous: true };
    try {
      const delivery=await sendBusinessMailOnTransport(ctx,claim.transport??"resend",{
        deliveryKey: claim.deliveryKey,
        to: claim.email,
        subject: "Confirm your DB Cinema basket reminders",
        html: rentalEmail({
          title: "Confirm your email",
          preview: "Confirm before we send up to two basket reminders.",
          url,
          button: "Confirm email and reminders",
          body: "<p>Someone asked DB Cinema Rentals to send up to two reminders about a saved rental basket.</p><p>Click below and then confirm on the page to receive them. If you didn’t request this, ignore this email; no reminders will be sent.</p><p>Equipment is not reserved, and this message contains no booking, payment, or identity information.</p>",
        }),
      });
      result={sent:delivery.sent,ambiguous:delivery.sent?false:delivery.failure.ambiguous};
    } catch {}
    await ctx.runMutation(internal.checkoutRecovery._finishGuestConfirmation, { id: claim.id, leaseUntil: claim.leaseUntil, sent: result.sent, ambiguous: Boolean(result.ambiguous) });
    return { sent: result.sent, ambiguous: Boolean(result.ambiguous) };
  },
});

export const recoverGuestConfirmations = internalAction({
  args:{},
  handler:async(ctx):Promise<void>=>{
    if (!backgroundJobsEnabled()) return;
    for (const observed of await ctx.runQuery(internal.checkoutRecovery._guestConfirmationsDue,{})) {
      try {
        await ctx.runAction(internal.checkoutRecoveryMail.sendGuestConfirmation,{id:observed.id});
      } catch {
        try { await ctx.runMutation(internal.checkoutRecovery._deferGuestConfirmation,observed); }
        catch { console.error("Could not defer basket confirmation",observed.id); }
      }
    }
  },
});
