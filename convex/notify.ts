"use node";

import { createHash, randomBytes } from "node:crypto";
import { returnHandoverDescription } from "../shared/rentalHandover";
import {rentalEmail,emailRows,emailMoney,emailEscape} from "../shared/rentalEmail";
import { CONTACT_EMAIL } from "../src/lib/site";
import { rentalSecurityEmailRows, rentalSecurityEmailNote } from "../shared/rentalSecurityEmail";
import { internalAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { v } from "convex/values";
import { OWNER_EMAIL, sendMail, sendBusinessMailTracked } from "./lib/mailer";
import { auditMessageText, sendRentalContextEmail } from "./lib/rentalContextEmail";
import { CANCELLATION_CREDIT_DAYS } from "../src/lib/cancellationPolicy";
import { bookingStockLines } from "../shared/rentalWindow";
import { rentalReminderDates } from "../shared/rentalReminderDates";
import { reminderItemTime } from "../shared/rentalEmailReminder";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { LEO_SUPPORT_PHONE, rentalUsesTrafalgarMeetingPoint, TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS } from "../shared/pickupLocation";
import { WATERSTONES_MAP_URL } from "./lib/pickupMap";
import { bookingVerificationExpired, verificationExpired, verificationValidUntil, verificationWindowClosed } from "../shared/verificationProgress";
import { customerDiditFailureNote } from "../shared/diditFailureReason";
import { renterRentalActionReady } from "./lib/renterRentalActionGate";
import { accountForRental } from "./lib/rentalAccount";
import { hasValidPaidCheckoutTimestamp } from "../shared/renterRentalActionGate";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";

async function sourceAllowed(ctx:any,bookingId:any){
  return !SOURCE_LEVEL_FENCE_READY||await ctx.runQuery((internal as any).diditShadow.bookingSourceAllowed,{bookingId});
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function rentalConversationUrl(bookingId: string) {
  const url = new URL("/account", process.env.APP_URL ?? "https://dbcinemarentals.com");
  url.searchParams.set("rental", bookingId);
  url.hash = "chat";
  return url.toString();
}

function rentalNoticeText(html:string, url:string, button:string) {
  if(/[\r\n]/.test(url)) throw new Error("Invalid rental notice link");
  const parsed=new URL(url), origin=new URL(process.env.APP_URL??"https://dbcinemarentals.com");
  if(parsed.origin!==origin.origin || parsed.username || parsed.password || (parsed.protocol!=="https:" && !(parsed.protocol==="http:" && ["localhost","127.0.0.1"].includes(parsed.hostname)))) throw new Error("Invalid rental notice link");
  return `${auditMessageText({to:"",subject:"",html})}\n\n${button}: ${parsed.toString()}`;
}

async function telegram(text: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  if (!token || !chat) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML" }),
    });
  } catch {
    /* best-effort */
  }
}

/** Thin shim over the shared mail transport; prepareOnly callers retain the exact payload for the durable delivery worker. */
async function email(
  ctx: any,
  to: string,
  subject: string,
  html: string,
  attachments?: Array<{ filename: string; path: string }>,
  /** Overrides the owner address — used to thread Gaffer follow-up replies. */
  replyToOverride?: string | string[],
  deliveryKey?: string,
  prepareOnly=false,
  text?:string,
) {
  const payload={to,subject,html,attachments,replyTo:replyToOverride,deliveryKey,...(text?{text}:{})};
  return prepareOnly ? payload : sendMail(ctx, payload);
}

export const bookingOwnerAlert = internalAction({
  args: {bookingId:v.id("bookings")},
  handler: async(ctx,{bookingId})=>{
    const b:any=await ctx.runQuery(internal.bookings.get,{bookingId});
    if(!b||!b.guestEmail||!renterRentalActionReady(b)||!await sourceAllowed(ctx,bookingId))return;
    const lines = b.lineItems
      .map(
        (li: any) =>
          `• ${emailEscape(li.title)} (${day(li.start)}→${day(li.end)}) ${emailEscape(emailMoney(li.lineTotal))}`,
      )
      .join("\n");
    const security = rentalSecurityEmailRows(b).map(([label, value]) => `${emailEscape(label)}: ${emailEscape(value)}`);
    if ((b.depositHoldAmount ?? 0) > 0) security.push(`Card hold: ${emailEscape(emailMoney(b.depositHoldAmount))}`);
    await telegram(
      `🎬 <b>New booking</b>\n${emailEscape(b.guestEmail)}\n${emailEscape(b.fulfilment)}\n${lines}\n<b>${emailEscape(emailMoney(b.total))}</b>${security.length ? `\n${security.join("\n")}` : ""}`,
    );
  },
});

export const paidVerificationEmail = internalAction({
  args: { prepareOnly:v.optional(v.boolean()), deliveryKey:v.optional(v.string()), bookingId:v.id("bookings"), reminder:v.boolean() },
  handler: async (ctx,args) => preparePaidVerificationEmail(ctx,args),
});

export async function preparePaidVerificationEmail(ctx:any,{bookingId,deliveryKey,prepareOnly,reminder}:{bookingId:any;deliveryKey?:string;prepareOnly?:boolean;reminder:boolean}) {
    const b:any=await ctx.runQuery(internal.bookings.get,{bookingId});
    if(!b?.guestEmail || b.status!=="pending_verification" || !hasValidPaidCheckoutTimestamp(b) || ["verified","rejected"].includes(b.idVerifyStatus) || b.cancellationDecision || b.returnDecision || verificationWindowClosed(b))return null;
    const secret=randomBytes(32).toString("base64url");
    const secretHash=createHash("sha256").update(secret).digest("hex");
    const claim:any=await ctx.runMutation(internal.accountClaims.preparePendingVerification,{bookingId,secretHash});
    if(!claim)return null;
    const app=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
    const url=`${app}/account/access?next=verification#${encodeURIComponent(secret)}`;
    const reviewPending=["manual_review","processing"].includes(b.idVerifyStatus);
    const title=reviewPending
      ? reminder?"Your rental verification is still being checked":"Payment received — verification in progress"
      : reminder?"Reminder: complete your rental checks":"Payment received — complete your rental checks";
    const rows:Array<[string,string]>=b.lineItems.map((li:any)=>[`${displayListingTitle(li.title)} · ${day(li.start)} to ${day(li.end)}`,emailMoney(li.lineTotal)]);
    rows.push(["Payment received",emailMoney(b.total)]);
    const body=reviewPending
      ? "Payment received. Your checks are in review; no action is needed unless we contact you."
      : "Payment received. Complete verification before handover; this rental is not confirmed yet.";
    const button=reviewPending?"Check verification progress":"Complete verification";
    const html=rentalEmail({title,preview:reviewPending?"Your verification is still in progress.":"Your rental still needs verification and approval.",url,button,body:`<p>${body}</p>${emailRows(rows)}<p>This private link works once and expires in 24 hours. Please do not forward it.</p>`});
    return email(ctx,claim.email,`${title} · DBC-${String(bookingId).slice(-8).toUpperCase()}`,html,undefined,undefined,deliveryKey,prepareOnly,rentalNoticeText(html,url,button));
}

export const bookingAlert = internalAction({
  args: { prepareOnly:v.optional(v.boolean()), deliveryKey:v.optional(v.string()), bookingId: v.id("bookings") },
  handler: async (ctx, { prepareOnly, deliveryKey, bookingId }) => {
    const b: any = await ctx.runQuery(internal.bookings.get, { bookingId });
    // Kept for old internal callers. Never email from a paid-but-unverified,
    // stale or expired approval; live confirmation notices use verificationEmail.
    if (!b||!b.guestEmail||!renterRentalActionReady(b)||!await sourceAllowed(ctx,bookingId)||b.idVerifyStatus!=="verified"||bookingVerificationExpired(b)) return null;
    const url=rentalConversationUrl(String(bookingId));
    const rows:Array<[string,string]>=b.lineItems.map((li:any)=>[`${displayListingTitle(li.title)} · ${day(li.start)} to ${day(li.end)}`,emailMoney(li.lineTotal)]);
    rows.push(["Payment received",emailMoney(b.total)],...rentalSecurityEmailRows(b));
    const button="Ask Gaffer about your rental",html=rentalEmail({title:"Your rental is confirmed",preview:"Payment and verification are complete. Your invoice and pickup details are in the approval email.",url,button,body:`<p>Thanks for renting with DB Cinema. Your payment and verification are complete, and this rental is confirmed.</p>${emailRows(rows)}${rentalSecurityEmailNote(b)?`<p>${rentalSecurityEmailNote(b)}</p>`:""}<p>Your invoice and any pickup details are in the verification approval email.</p><p>Gaffer can use this rental’s details and equipment list to help with your questions. Open your rental conversation and sign in with your checkout email if prompted.</p>`});
    const payload={to:b.guestEmail,subject:"Your rental is confirmed",html,text:rentalNoticeText(html,url,button),deliveryKey};
    return prepareOnly?payload:sendMail(ctx,payload);
  },
});

/** Emails a waitlisted renter when their item frees up for their requested dates. */
export const waitlistEmail = internalAction({
  args: { email: v.string(), title: v.string(), slug: v.string(), start: v.number(), end: v.number(), deliveryKey: v.string() },
  handler: async (ctx, a): Promise<{sent:boolean;ambiguous?:boolean}> => {
    const app = process.env.APP_URL ?? "https://dbcinemarentals.com";
    const esc = (s:string) => s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
    const url=`${app}/gear/${encodeURIComponent(a.slug)}?start=${day(a.start)}&end=${day(a.end)}`;
    const title=displayListingTitle(a.title);
    return sendBusinessMailTracked({to:a.email,subject:`${title} is available for your dates`,html:`<h2>Your availability alert</h2><p><b>${esc(title)}</b> is available for ${day(a.start)} – ${day(a.end)}. This alert does not reserve the item; prices and stock are checked again at checkout.</p><p><a href="${url}">Review and book</a></p><p><a href="${app}/account#plans">Manage alerts</a></p>`,deliveryKey:a.deliveryKey});
  },
});

/** Emails the renter when their ID-verification status changes (verified / needs-retry). */
export const verificationEmail = internalAction({
  args: { prepareOnly:v.optional(v.boolean()), deliveryKey:v.optional(v.string()), bookingId: v.id("bookings"), status: v.string() },
  handler: async (ctx, { prepareOnly, deliveryKey, bookingId, status }):Promise<any> => {
    const b: any = await ctx.runQuery(internal.bookings.get, { bookingId });
    const pendingResolution=b?.status==="pending_verification"&&hasValidPaidCheckoutTimestamp(b)&&status!=="verified"&&!verificationWindowClosed(b);
    if (!b || !b.guestEmail || b.idVerifyStatus!==status || (!["confirmed","active"].includes(b.status)&&!pendingResolution) || status === "verified" && verificationExpired(b)) return null;
    if (status === "verified" && (!renterRentalActionReady(b)||!await sourceAllowed(ctx,bookingId))) return null;
    const app = process.env.APP_URL ?? "https://dbcinemarentals.com";
    const url=`${app}/account/verification/${encodeURIComponent(bookingId)}`;
    const verificationExpiry = status === "verified" ? verificationValidUntil(b) : null;
    const verificationExpiryLabel = verificationExpiry != null
      ? new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "Europe/London" }).format(new Date(verificationExpiry))
      : null;
    const featureLabels = { identity: "photo ID", selfie: "selfie", address: "proof of address" } as const;
    const verificationChecks = b.verificationChecks ?? {};
    const checksWithStatus = (states: string[]) => Object.entries(featureLabels)
      .filter(([feature]) => states.includes(verificationChecks[feature]))
      .map(([, label]) => label);
    const needsUpdate = checksWithStatus(["requires_input"]);
    const underReview = checksWithStatus(["review"]);
    const notApproved = checksWithStatus(["rejected"]);
    const unconfirmed = Object.entries(featureLabels)
      .filter(([feature]) => verificationChecks[feature] !== "approved")
      .map(([, label]) => label);
    const joinLabels = (labels: string[]) => labels.length ? labels.join(", ") : "the requested document";
    const documentTips = "Use a clear, unedited image with every edge and all text visible. For proof of address, choose a recent document showing your full name and current address, then follow any specific instructions on the verification page.";
    const messages:Record<string,{title:string;body:string;button:string}>={
      verified:{title:"Your rental is confirmed",body:`Payment and verification passed. Your verification approval is valid for 90 days from approval, until ${verificationExpiryLabel ?? "the expiry date shown in your account"}. Eligible future rentals on this account can reuse it if it is still valid at pickup.`,button:"Open your rental"},
      manual_review:{title:"Your verification is being checked",body:b.diditProviderStatus === "Approved"
        ? `Didit returned an approval, but its latest record is missing a confirmed result for ${joinLabels(unconfirmed)}. Your rental stays pending while we reconcile the provider record. You do not need to upload again unless the verification page asks you to.`
        : `Didit has referred ${joinLabels(underReview)} for review. No action is needed now; we’ll contact you if a new document is required.`,button:"View verification status"},
      rejected:{title:"Your verification needs attention",body:`${customerDiditFailureNote(b.verificationNote) || `Didit did not approve ${joinLabels(notApproved)}.`} Open the verification page to see the next step. ${documentTips}`,button:"Review verification"},
      processing:{title:"A verification document needs attention",body:`Didit flagged ${joinLabels([...needsUpdate, ...underReview, ...notApproved])}. Open the verification page to see its reason and next step. ${documentTips}`,button:"Review verification"},
      requires_input:{title:"Update your verification documents",body:`Didit needs an update to ${joinLabels(needsUpdate)}. Open the verification page and follow its request. ${documentTips}`,button:"Update documents"},
      canceled:{title:"Continue your verification",body:"Your verification session was cancelled. Open your rental to continue the required checks.",button:"Continue verification"},
    };
    const message=messages[status];if(!message)return null;
    let detail="",attachments: Array<{filename:string;content:string}>|undefined;
    if(status==="verified"){
      if (rentalUsesTrafalgarMeetingPoint(b)) {
        const isReturn = b.fulfilment === "delivery";
        const rows: Array<[string, string]> = bookingStockLines(b).map((line: any) => [
          displayListingTitle(line.title),
          `${day(isReturn ? line.end : line.start)} · ${(isReturn ? line.returnTime : line.pickupTime) ?? "time to be confirmed"}`,
        ]);
        detail = `<h2>${isReturn ? "Return details" : "Pickup details"}</h2><p>${emailEscape(TRAFALGAR_PICKUP_ADDRESS)}</p><p>${emailEscape(TRAFALGAR_PICKUP_INSTRUCTIONS)}</p><p><a href="${emailEscape(WATERSTONES_MAP_URL)}">Open ${isReturn ? "return" : "pickup"} point in Google Maps</a></p>${emailRows(rows)}<p>All times are London local time.</p>`;
      }
      const leoPhoneHref=LEO_SUPPORT_PHONE.replace(/[^+\d]/g,"");
      detail+=`<p>Call Leo: <a href="tel:${emailEscape(leoPhoneHref)}">${emailEscape(LEO_SUPPORT_PHONE)}</a></p>`;
      const invoice:any=await ctx.runAction(internal.invoice.invoiceEmail,{bookingId,prepareOnly:true,deliveryKey});
      if(!invoice?.attachments?.length)throw Error("Verification invoice PDF is unavailable");
      attachments=invoice.attachments;
      detail+=`<p>Your rental invoice is attached as a PDF. Gaffer can use this rental’s details and equipment list to help with your questions. Open your rental conversation and sign in with your checkout email if prompted.</p>`;
    }
    const conversation=rentalConversationUrl(String(bookingId));
    const actionUrl=status==="verified"?conversation:url,button=status==="verified"?"Ask Gaffer about your rental":message.button;
    const html=rentalEmail({title:message.title,preview:message.body,url:actionUrl,button,body:`<p>${emailEscape(message.body)}</p>${detail}`,helpText:"Need help? Open your rental conversation to message our team."});
    const payload={to:b.guestEmail,subject:message.title,html,text:rentalNoticeText(html,actionUrl,button),attachments,deliveryKey};
    return prepareOnly?payload:sendMail(ctx,payload);
  },
});

export const verificationReviewAlert = internalAction({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const b: any = await ctx.runQuery(internal.bookings.get, { bookingId });
    if (!b) return;
    await sendMail(ctx, { to: OWNER_EMAIL(), subject: "Db Cinema verification needs human review",
      html: `<p>Booking ${bookingId} for ${String(b.guestEmail ?? "unknown").replace(/[&<>]/g, "")} is awaiting a human verification review.</p><p>${emailEscape(b.verificationNote ?? "Didit referred this verification for review.")}</p><p>Open the admin bookings panel to review it; do not hand over equipment until approved.</p>` });
  },
});

/** Emails the renter when their booking is cancelled (refund or store-credit summary). */
export const cancellationEmail = internalAction({
  args: { prepareOnly:v.optional(v.boolean()), deliveryKey:v.optional(v.string()), bookingId: v.id("bookings"), mode: v.string(), refundAmount: v.number(), creditAmount: v.number() },
  handler: async (ctx, { prepareOnly, deliveryKey, bookingId, mode, refundAmount, creditAmount }) => {
    const b: any = await ctx.runQuery(internal.bookings.get, { bookingId });
    if (!b) return null;
    const account=await accountForRental(ctx,b),recipient=account?.email??(b.accountId?null:b.guestEmail);
    if(!recipient)return null;
    const app=process.env.APP_URL??"https://dbcinemarentals.com",url=`${app}/account?rental=${encodeURIComponent(bookingId)}#chat`;
    const rows:Array<[string,string]>=[];
    if(refundAmount>0)rows.push([mode==="no_refund"||mode==="credit"?"Separately refundable security to original payment method":"Refund to original payment method",emailMoney(refundAmount)]);
    if(creditAmount>0)rows.push([mode==="credit"?"Account credit added":"Account credit restored",emailMoney(creditAmount)]);
    const detail=mode==="credit"?`<p>Account credit is available for future rentals for ${CANCELLATION_CREDIT_DAYS} days. No rental cash refund is issued for the amount converted to credit. Any separately refundable security shown above is returned to the original payment method; bank processing times vary.</p>`:mode==="refund"?(refundAmount>0?"<p>Your refund is returned to the original payment method. Bank processing times vary.</p>":"<p>No cash refund is due under this cancellation.</p>"):mode==="no_refund"?`<p>No rental refund or account credit is due under the accepted terms. Any separately refundable security shown above is returned to the original payment method; bank processing times vary.</p>`:"<p>No payment was taken, so there is no payment to refund.</p>";
    return email(ctx,recipient,"Your DB Cinema booking is cancelled",rentalEmail({title:"Booking cancelled",preview:"Your cancellation and settlement summary.",url,button:"View cancellation",body:`<p>Your rental request has been cancelled.</p>${emailRows(rows)}${detail}<p>Any uncaptured card authorisation is released separately.</p>`}),undefined,undefined,deliveryKey,prepareOnly);
  },
});

/** Emails the renter when a reschedule/extend is applied. */
export const changeEmail = internalAction({
  args: { bookingId: v.id("bookings"), kind: v.string(), detail: v.optional(v.string()), expectedAccountId: v.optional(v.id("accounts")), expectedRecipientEmail: v.optional(v.string()), refundId: v.optional(v.id("rental_refunds")) },
  handler: async (ctx, { bookingId, kind, detail, expectedAccountId, expectedRecipientEmail, refundId }) => {
    const recipient: any = await ctx.runQuery(internal.rentalOperations.changeRecipient, { bookingId, ...(expectedAccountId ? { expectedAccountId } : {}), ...(expectedRecipientEmail !== undefined ? { expectedRecipientEmail } : {}) });
    if (!recipient) {
      if (refundId) await ctx.runMutation(internal.rentalOperations.alertRefundContactChange, { bookingId, refundId });
      return;
    }
    const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
    const app = process.env.APP_URL ?? "https://dbcinemarentals.com";
    const subj = kind === "rescheduled" ? "Your Db Cinema rental has been rescheduled" : "Your Db Cinema rental was updated";
    const html = `<h2>Rental updated</h2><p>Your rental has been <b>${escape(kind)}</b>${detail ? ` — ${escape(detail)}` : ""}.</p><p>See it any time in <a href="${app}/account?rental=${encodeURIComponent(bookingId)}#chat">your account</a>.</p>`;
    const deliveryKey = createHash("sha256")
      .update(`${String(bookingId)}\n${recipient.email.trim().toLowerCase()}\n${kind}\n${detail ?? ""}`)
      .digest("hex");
    await sendRentalContextEmail(ctx, bookingId, `rental-change:${deliveryKey}`, {
      to: recipient.email,
      subject: subj,
      html,
    });
  },
});

export const timeChangeEmail = internalAction({
  args:{bookingId:v.id("bookings"),detail:v.string(),deliveryKey:v.string(),prepareOnly:v.boolean(),changeKind:v.optional(v.union(v.literal("pickup"),v.literal("return")))},
  handler:async(ctx,{bookingId,detail,deliveryKey,prepareOnly,changeKind}):Promise<any>=>{
    const recipient: {email:string}|null=await ctx.runQuery(internal.rentalOperations.changeRecipient,{bookingId});
    if(!recipient)return null;
    const app=process.env.APP_URL??"https://dbcinemarentals.com",url=`${app}/account?rental=${encodeURIComponent(bookingId)}#chat`;
    const label=changeKind==="return"?"return":"pickup";
    return email(ctx, recipient.email,`Your DB Cinema ${label} time changed`,rentalEmail({title:`${label==="return"?"Return":"Pickup"} time updated`,preview:`Please review your updated ${label} details.`,url,button:"View rental conversation",body:`<p>${emailEscape(detail)}</p><p>All times are London local time. Your agreed charges remain unchanged.</p>`}),undefined,undefined,deliveryKey,prepareOnly);
  },
});

/**
 * A team notification for a contact-form submission. The customer message and
 * all replies live in Admin → Messages → Emails so the conversation stays
 * tracked; replying to this notification is not a customer-reply path.
 */
export const contactAlert = internalAction({
  args: { name: v.string(), email: v.string(), message: v.string() },
  handler: async (ctx, a) => {
    const owner = process.env.OWNER_EMAIL?.trim() || CONTACT_EMAIL;
    const app = process.env.APP_URL ?? "https://dbcinemarentals.com";
    await email(ctx,
      owner,
      `✉️ New request — ${a.name}`,
      `<h2>New request for the team</h2>
       <p><b>${esc(a.name)}</b> &lt;${esc(a.email)}&gt;</p>
       <pre style="white-space:pre-wrap;font-family:inherit;font-size:14px;border-left:3px solid #e0992f;padding:2px 0 2px 14px;margin:16px 0">${esc(a.message)}</pre>
       <p style="color:#888">Review this request in <a href="${app}/admin">Admin → Messages → Other requests</a>. If you need to email the applicant, open it as a conversation from there.</p>`,
      undefined,
    );
    await telegram(
      `✉️ <b>New contact message</b>\nFrom: ${esc(a.name)} (${esc(a.email)})\n\n${esc(a.message)}`,
    );
  },
});

export const contactAutoReply = internalAction({
  args: { contactId: v.id("contact_messages"), name: v.string(), email: v.string(), message: v.string(), attempt: v.optional(v.number()) },
  handler: async (ctx, a) => {
    const attempt = a.attempt ?? 0;
    const baseUrl = (process.env.APP_URL ?? "https://dbcinemarentals.com").replace(/\/+$/, "");
    const secret = process.env.INBOUND_EMAIL_SECRET;
    let retryable = true;
    if (secret) {
      try {
        const response = await fetch(`${baseUrl}/api/email/inbound`, {
          method: "POST", signal: AbortSignal.timeout(175_000),
          headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
          body: JSON.stringify({ source: "contact-form", contactId: a.contactId, name: a.name, email: a.email, message: a.message }),
        });
        const result: any = await response.json().catch(() => null);
        if (response.ok && (result?.replied === true || result?.duplicate === true)) {
          await ctx.runMutation(internal.contact.markAutoHandled, { id: a.contactId });
          return { ok: true, replied: result.replied === true };
        }
        retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        console.error("[contact] Gaffer delivery incomplete", response.status, "attempt", attempt + 1);
      } catch { console.error("[contact] Gaffer request failed, attempt", attempt + 1); }
    } else { retryable = false; console.error("[contact] Gaffer inbound authentication is not configured"); }
    if (retryable && attempt < 3) {
      await ctx.scheduler.runAfter([120_000, 300_000, 900_000][attempt], internal.notify.contactAutoReply, { ...a, attempt: attempt + 1 });
      return { ok: false, retrying: true };
    }
    await ctx.runMutation(internal.contact.alertGafferReplyFailure, { id: a.contactId });
    await email(ctx, process.env.OWNER_EMAIL?.trim() || CONTACT_EMAIL, "Website message needs a reply", `<p>Gaffer could not complete a reply to a contact-form enquiry. Review the central Messages inbox.</p><p>Contact ID: ${esc(a.contactId)}</p>`, undefined, undefined, `contact-failed:${a.contactId}`);
    return { ok: false, escalated: true };
  },
});

/** Send one branded owner digest only after Gaffer has fully resolved a customer issue. */
export const emailResolvedSummary = internalAction({
  args: {
    threadId: v.id("email_threads"),
    inboundId: v.id("email_messages"),
    outboundId: v.id("email_messages"),
    attempt: v.optional(v.number()),
  },
  handler: async (ctx, a) => {
    const context: any = await ctx.runQuery(internal.emailInbox.resolvedSummaryContext, {
      threadId: a.threadId,
      inboundId: a.inboundId,
      outboundId: a.outboundId,
    });
    if (!context) return { ok: false, skipped: true };

    const { thread, inbound, outbound } = context;
    const app = (process.env.APP_URL ?? "https://dbcinemarentals.com").replace(/\/+$/, "");
    const subjectLine = `Gaffer resolved: ${String(thread.subject || "Customer email").replace(/[\r\n\t]+/g, " ").trim().slice(0, 180)}`;
    const preview = `${thread.name || thread.email} — Gaffer answered their email.`;
    const messageBlock = (title: string, text: string) =>
      `<h2 style="margin:22px 0 8px;font-size:15px;color:#191817">${emailEscape(title)}</h2><p style="margin:0;white-space:pre-wrap">${emailEscape(text).replace(/\r?\n/g, "<br>")}</p>`;
    const html = rentalEmail({
      title: "Gaffer resolved a customer email",
      preview,
      url: `${app}/admin`,
      button: "Open admin inbox",
      helpText: "No follow-up is pending unless you choose to review the conversation.",
      body: `<p><strong>Customer:</strong> ${emailEscape(thread.name || "Renter")} &lt;${emailEscape(thread.email)}&gt;</p><p><strong>Subject:</strong> ${emailEscape(thread.subject)}</p>${messageBlock("Customer asked", inbound.text)}${messageBlock("Gaffer replied", outbound.text)}`,
    });
    const deliveryKey = `gaffer-resolved:${String(thread._id)}:${String(inbound._id)}`;
    const sent = await email(ctx, OWNER_EMAIL(), subjectLine, html, undefined, undefined, deliveryKey);
    if (sent) return { ok: true };

    const attempt = Math.max(0, Math.floor(a.attempt ?? 0));
    const delays = [120_000, 300_000, 900_000];
    if (attempt < delays.length) {
      await ctx.scheduler.runAfter(delays[attempt], internal.notify.emailResolvedSummary, { ...a, attempt: attempt + 1 });
      return { ok: false, retrying: true };
    }
    console.error("[email] Gaffer resolution summary could not be delivered", String(thread._id));
    return { ok: false, escalated: true };
  },
});

const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Team heads-up only; the durable email and its reply route live in emailInbox. */
export const gafferFollowUpSentAlert = internalAction({
  args: { to: v.string(), summary: v.string() },
  handler: async (_ctx, a) => {
    await telegram(`📨 <b>Gaffer follow-up sent</b>\nTo: ${esc(a.to)}\n\n${esc(a.summary.slice(0, 500))}`);
  },
});

/** Keep legacy scheduled callers on the same tracked, replyable email path. */
export const followUpEmail = internalAction({
  args: { to: v.string(), name: v.string(), subject: v.string(), summary: v.string(), replyKey: v.string() },
  handler: async (ctx, a) => {
    const result: any = await ctx.runAction(internal.emailInbox.sendGafferFollowUp, {
      email: a.to,
      name: a.name,
      subject: a.subject,
      text: a.summary,
      replyKey: a.replyKey,
    });
    if (!result?.ok) throw new Error("Gaffer follow-up email could not be sent");
    await telegram(`📨 <b>Gaffer follow-up sent</b>\nTo: ${esc(a.to)}\n\n${esc(a.summary.slice(0, 500))}`);
  },
});

/**
 * Retained for any already-scheduled legacy jobs. New follow-up replies are
 * handled by /api/email/inbound and must never be forwarded straight to the
 * owner without passing through Gaffer first.
 */
export const followUpReplyAlert = internalAction({
  args: { email: v.string(), body: v.string() },
  handler: async () => {
    console.warn("[email/follow-up] suppressed legacy owner-only reply alert; inbound messages must pass through Gaffer");
    return { ignored: "legacy owner-only routing disabled" as const };
  },
});

/** High-priority owner alert, sent only when an email customer explicitly asks for a human. */
export const emailHumanRequestAlert = internalAction({
  args: { email: v.string(), subject: v.string(), body: v.string(), inboundId: v.id("email_messages"), attempt: v.optional(v.number()) },
  handler: async (ctx, a) => {
    const attempt = Math.max(1, Math.min(3, Math.floor(a.attempt ?? 1)));
    const subject = `URGENT: Human requested — ${a.subject.slice(0, 160)}`;
    const html = `<p><b>A customer requested a human reply.</b></p><p>From: ${esc(a.email)}<br/>Subject: ${esc(a.subject)}</p><blockquote>${esc(a.body).replace(/\n/g, "<br/>")}</blockquote>`;
    const owner = OWNER_EMAIL();
    let deliveryStatus: "accepted" | "failed_before_dispatch" | "uncertain" = "uncertain";
    let deliveredByBackup = false;
    try {
      const result = await ctx.runAction(internal.gmailTransport.send, {
        mail: { to: owner, subject, html, deliveryKey: `human-request:${a.inboundId}` },
      });
      if (result?.sent === true || result?.status === "accepted") deliveryStatus = "accepted";
      else if (result?.status === "failed_before_dispatch") deliveryStatus = "failed_before_dispatch";
    } catch (error) {
      console.error("[email/human-alert] delivery attempt failed", String((error as any)?.message ?? error));
    }

    if (deliveryStatus === "failed_before_dispatch") {
      try {
        const backup = await sendBusinessMailTracked({
          to: owner,
          subject,
          html,
          deliveryKey: `human-request-fallback:${a.inboundId}`,
        });
        if (backup.sent) {
          deliveryStatus = "accepted";
          deliveredByBackup = true;
        } else if (backup.ambiguous) {
          deliveryStatus = "uncertain";
        }
      } catch (error) {
        deliveryStatus = "uncertain";
        console.error("[email/human-alert] backup delivery outcome unavailable", String((error as any)?.message ?? error));
      }
    }

    if (deliveryStatus === "accepted") {
      const route = deliveredByBackup ? " via backup email" : "";
      await telegram(`🚨 <b>URGENT — customer requested a human</b>${route}\nFrom: ${esc(a.email)}\nSubject: ${esc(a.subject)}\n\n${esc(a.body.slice(0, 800))}`);
      return;
    }

    console.error(`[email/human-alert] owner alert ${deliveryStatus} on attempt ${attempt}/3`);
    if (attempt < 3) {
      await ctx.runMutation(internal.emailInbox.scheduleHumanRequestAlertRetry, {
        email: a.email,
        subject: a.subject,
        body: a.body,
        inboundId: a.inboundId,
        failedAttempt: attempt,
      });
      const retryNote = deliveryStatus === "uncertain"
        ? "Delivery could not be confirmed; retrying with the same safe delivery key."
        : "Both email routes were unavailable before delivery; retry scheduled.";
      await telegram(`🚨 <b>URGENT — human request email needs retry</b>\nFrom: ${esc(a.email)}\nSubject: ${esc(a.subject)}\n${retryNote} Attempt ${attempt}/3.`);
      return;
    }

    const finalNote = deliveryStatus === "uncertain"
      ? "Delivery outcome is unconfirmed after 3 attempts. Check the owner inbox before manually resending."
      : "Email could not be delivered after 3 attempts via Gmail or the backup route.";
    await telegram(`🚨 <b>URGENT — human request email needs attention</b>\nFrom: ${esc(a.email)}\nSubject: ${esc(a.subject)}\n${finalNote}`);
  },
});

/** A lead from the Gaffer voice agent — emailed to the owner + Telegram. */
export const ownerLead = internalAction({
  args: {
    kind: v.string(),
    name: v.string(),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    message: v.string(),
  },
  handler: async (ctx, a) => {
    const owner = process.env.OWNER_EMAIL?.trim() || CONTACT_EMAIL;
    const who = `${a.name}${a.phone ? ` · ${a.phone}` : ""}${a.email ? ` · ${a.email}` : ""}`;
    await email(ctx,
      owner,
      `📞 Gaffer voice — ${a.kind}: ${a.name}`,
      `<h2>New ${emailEscape(a.kind)} from the Gaffer phone line 🎬</h2>
       <p><b>${emailEscape(who)}</b></p>
       <pre style="white-space:pre-wrap;font-family:inherit;font-size:14px">${emailEscape(a.message)}</pre>
       <p style="color:#888">Captured automatically by Gaffer (voice). Reply to follow up.</p>`,
    );
    await telegram(`📞 <b>Gaffer voice · ${emailEscape(a.kind)}</b>\n${emailEscape(who)}\n\n${emailEscape(a.message)}`);
  },
});

/** Daily-ish reminders: pickup tomorrow / return today (email + Telegram). */
export const sendReminders = internalAction({
  args: {},
  handler: async (ctx) => {
    const feed: any[] = await ctx.runQuery(internal.bookings.remindersFeed, {});
    const { today, tomorrow } = rentalReminderDates(Date.now());
    let queued = 0;
    for (const b of feed) {
      const startDay = new Date(b.start).toISOString().slice(0, 10);
      const endDay = new Date(b.end).toISOString().slice(0, 10);

      if ((b.pickupDays ?? [startDay]).includes(tomorrow)) {
        const result:any=await ctx.runMutation(internal.rentalEmailDelivery.queueReminder,{bookingId:b._id,kind:"pickup_reminder",...(b.pickupDays?{reminderDay:tomorrow}:{})});
        if(result?.queued){await telegram(`⏰ <b>Pickup reminder queued</b>\n${esc(b.guestEmail)} ${esc(b.pickupTime ?? "")}\n${esc(b.summary)}`);queued++;}
      }
      if ((b.returnDays ?? [endDay]).includes(today)) {
        const result:any=await ctx.runMutation(internal.rentalEmailDelivery.queueReminder,{bookingId:b._id,kind:"return_reminder",...(b.returnDays?{reminderDay:today}:{})});
        if(result?.queued){await telegram(`⏰ <b>Return reminder queued</b>\n${esc(b.guestEmail)} ${esc(b.returnTime ?? "")}\n${esc(b.summary)}`);queued++;}
      }
    }
    return { checked: feed.length, queued };
  },
});

export const rentalReminderEmail=internalAction({args:{bookingId:v.id("bookings"),kind:v.union(v.literal("pickup"),v.literal("return")),deliveryKey:v.string(),prepareOnly:v.optional(v.boolean()),reminderDay:v.optional(v.string())},handler:async(ctx,{bookingId,kind,deliveryKey,prepareOnly,reminderDay})=>{
 const booking:any=await ctx.runQuery(internal.bookings.receiptContext,{bookingId});if(!booking?.guestEmail||!Array.isArray(booking.lineItems)||!booking.lineItems.length)return null;
 const pickup=kind==="pickup";
 const reminder:any=await ctx.runQuery(internal.rentalEmailDelivery.reminderEmailLines,{bookingId,kind:pickup?"pickup_reminder":"return_reminder",...(reminderDay?{reminderDay}:{})});
 const lines:any[]=reminder?.lines??[];if(!lines.length)return null;
 const event=pickup?(reminder.fulfilment==="delivery"?"delivery":"pickup"):returnHandoverDescription(reminder.fulfilment,reminder.deliveryLegs);
 const details=lines.map((rentalLine:any)=>{
   const date=day(pickup?rentalLine.start:rentalLine.end);
   const time=pickup?reminderItemTime(rentalLine.pickupTime,reminder.pickupTime):reminderItemTime(rentalLine.returnTime,reminder.returnTime);
   return `${rentalLine.qty}× ${displayListingTitle(rentalLine.title)} · ${date}${time?` at ${time}`:""}`;
 }).map(emailEscape).join("; ");
 const app=(process.env.APP_URL??"https://dbcinemarentals.com").replace(/\/+$/,"");
 const subject=pickup?`Your DB Cinema ${event} is tomorrow 🎬`:`Your DB Cinema ${event} is due today`;
 const body=pickup?`<p>Quick reminder — ${reminderDay?"the items below are scheduled for": "your rental"} ${emailEscape(event)} ${reminderDay?"":"is "}<b>tomorrow</b>.</p><p>${details}</p><p>Windows: 09:00–22:00.</p>`:`<p>Reminder — ${reminderDay?"the items below are due for":"your rental"} ${emailEscape(event)} ${reminderDay?"":"is due "}<b>today</b>. Late returns may incur charges under your rental terms.</p><p>${details}</p>`;
 const payload=await email(ctx,booking.guestEmail,subject,rentalEmail({title:pickup?`${event === "delivery" ? "Delivery" : "Pickup"} tomorrow`:`${event === "courier collection" ? "Courier collection" : "Return"} due today`,preview:pickup?`Your rental ${event} is tomorrow.`:`Your rental ${event} is due today.`,url:`${app}/account?rental=${encodeURIComponent(bookingId)}#chat`,button:"Open rental conversation",body}),undefined,undefined,deliveryKey,prepareOnly);
 return prepareOnly&&payload&&typeof payload==="object"?{...payload,reminderSnapshot:reminder.schedule}:payload;
}});

/** Forward a renter chat message to the owner/bot via Telegram. */
export const renterChat = internalAction({
  args: { email: v.string(), text: v.string(),bookingId:v.optional(v.id("bookings")) },
  handler: async (ctx, { email, text,bookingId }) => {
    const booking=bookingId?await ctx.runQuery(internal.bookings.get,{bookingId}):null;
    const esc=(text:string)=>text.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]!);
    const origin=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
    await telegram(`💬 <b>Renter message</b>\nFrom: ${esc(email)}${booking?`\n${esc(booking.status)}`:""}\n\n${esc(text)}\n\n<a href="${origin}/admin${bookingId?`?rental=${bookingId}`:""}#messages">Open conversation</a>`);
  },
});
