import { action, internalQuery, mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { bump } from "./rateLimit";
import { cartLine } from "./checkoutCartData";
import { existingRentalEquipmentTarget } from "../shared/gafferBookingContext";
import { MAX_VOICE_EMAIL_LENGTH } from "../shared/voiceContact";

/**
 * A lead captured by the Gaffer voice agent (phone or web call): a booking,
 * an inquiry, a gear issue, or a callback. Stored in the contact inbox AND
 * emailed to the owner + pinged on Telegram so nothing from a call is missed.
 */
export const lead = mutation({
  args: {
    secret: v.string(),
    sourceKey: v.string(),
    kind: v.string(), // booking | inquiry | issue | callback
    name: v.string(),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    message: v.string(),
  },
  handler: async (ctx, a) => {
    if (!process.env.VOICE_WEBHOOK_SECRET || a.secret !== process.env.VOICE_WEBHOOK_SECRET) throw Error("Unauthorized voice lead.");
    if (!/^(web|phone):[a-f0-9]{64}$/.test(a.sourceKey)) throw Error("Invalid voice lead source.");
    const kind=a.kind.trim(),name=a.name.trim(),message=a.message.trim(),phone=a.phone?.trim(),email=a.email?.trim();
    if(!kind || kind.length>20 || !name || name.length>120 || !message || message.length>4000 || (phone?.length??0)>40 || (email?.length??0)>MAX_VOICE_EMAIL_LENGTH)throw Error("Voice lead details are invalid.");
    if(!(await bump(ctx,`voice-lead:${a.sourceKey}`,20,60000)).allowed)throw Error("The team is receiving many requests. Please try again shortly.");
    if(!(await bump(ctx,`voice-lead:${a.sourceKey.split(":")[0]}:global`,300,60000)).allowed)throw Error("The team is receiving many requests. Please try again shortly.");
    const body = `[VOICE · ${kind}] ${name}${phone ? ` · ${phone}` : ""}${email ? ` · ${email}` : ""}\n${message}`;
    const leadId = await ctx.db.insert("contact_messages", {
      name,
      // Keep this empty when the caller did not provide an address. A fake
      // internal address looks replyable in Admin and can misroute a response.
      email: email || "",
      message: body,
      routedTo: `voice-${kind}`,
      handled: false,
    });
    // Shared customer memory: phone/web voice leads are keyed by the email the caller gave.
    if (email) await ctx.scheduler.runAfter(0, internal.customerMemory.recordSignal, {
      email, channel: a.sourceKey.startsWith("web:") ? "voice_web" : "voice_phone", text: message,
    });
    await ctx.scheduler.runAfter(0, internal.notify.ownerLead, {
      kind, name, phone:phone||undefined, email:email||undefined, message,
    });
    return { ok: true, leadId };
  },
});

export const quoteLead = internalQuery({
  args: { leadId: v.id("contact_messages") },
  handler: async (ctx, { leadId }) => {
    const lead = await ctx.db.get(leadId);
    return lead?.routedTo?.startsWith("voice-") ? lead : null;
  },
});

export const prepareQuotedCart = action({
  args: { secret: v.string(), leadId: v.id("contact_messages"), email: v.string(), shareKey: v.string(), lines: v.array(cartLine) },
  handler: async (ctx, args): Promise<{ ok: true }> => {
    const secret = process.env.VOICE_WEBHOOK_SECRET;
    if (!secret || args.secret !== secret) throw Error("Unauthorized voice quote.");
    const lead = await ctx.runQuery(internal.voice.quoteLead, { leadId: args.leadId });
    const email = args.email.trim().toLowerCase();
    if (!lead || !lead.email || lead.email.trim().toLowerCase() !== email) throw Error("Voice quote recipient does not match the saved lead.");
    const callNotes = lead.message.slice(lead.message.indexOf("\n") + 1);
    if (existingRentalEquipmentTarget([{ role: "user", content: callNotes }])) {
      throw Error("Existing rental equipment requests must be reviewed in the rental chat.");
    }
    await ctx.runMutation(internal.checkoutCartData.create, { email, shareKey: args.shareKey, lines: args.lines });
    return { ok: true };
  },
});
