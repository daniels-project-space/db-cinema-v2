"use node";

import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { CONTACT_EMAIL } from "../src/lib/site";
import { sendMail } from "./lib/mailer";

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]!));

export const deliver = internalAction({
  args: { deliveryId: v.id("account_admin_email_deliveries") },
  handler: async (ctx, { deliveryId }) => {
    const delivery = await ctx.runMutation(internal.accountAdmin.claimBlockEmail, { deliveryId });
    if (!delivery) return;
    let sent = false;
    let error: string | undefined;
    try {
      sent = await sendMail({
        deliveryKey: `account-restriction:${delivery.accountId}:${delivery.blockedAt}`,
        to: delivery.recipientEmail,
        replyTo: CONTACT_EMAIL,
        subject: "An update about your DB Cinema account",
        html: `<h2>Your DB Cinema account has been restricted</h2><p>Your account is currently unable to start new rentals. This decision does not cancel existing rentals or remove account balances and refund controls.</p><p>If you believe this is a mistake or would like the decision reviewed, reply to this email or contact <a href="mailto:${escapeHtml(CONTACT_EMAIL)}">${escapeHtml(CONTACT_EMAIL)}</a>.</p><p>DB Cinema Rentals</p>`,
      });
      if (!sent) error = "Email provider did not accept the notice";
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Email provider error";
    }
    await ctx.runMutation(internal.accountAdmin.finishBlockEmail, { deliveryId, generation: delivery.generation, sent, ...(error ? { error } : {}) });
  },
});
