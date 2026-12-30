"use node";

import { createHash, randomBytes } from "node:crypto";
import { returnHandoverDescription } from "../shared/rentalHandover";
import {rentalEmail,emailRows,emailMoney,emailEscape} from "../shared/rentalEmail";
import { CONTACT_EMAIL } from "../src/lib/site";
import { rentalSecurityEmailRows, rentalSecurityEmailNote } from "../shared/rentalSecurityEmail";
import { internalAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { OWNER_EMAIL, sendMail, sendMailWithOutcome, formatMailFailure, sendBusinessMailTracked, sendBusinessMailOnTransport } from "./lib/mailer";
import { auditMessageText, sendRentalContextEmail } from "./lib/rentalContextEmail";
import { CANCELLATION_CREDIT_DAYS } from "../src/lib/cancellationPolicy";
import { bookingStockLines } from "../shared/rentalWindow";
import { rentalReminderDates } from "../shared/rentalReminderDates";
import { reminderItemTime } from "../shared/rentalEmailReminder";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { rentalUsesTrafalgarMeetingPoint } from "../shared/pickupLocation";
import { LEO_SUPPORT_PHONE, TRAFALGAR_PICKUP_ADDRESS, TRAFALGAR_PICKUP_INSTRUCTIONS } from "./lib/pickupLocation";
import { WATERSTONES_MAP_URL } from "./lib/pickupMap";
import { bookingVerificationExpired, hasVerificationDocumentConcern, VERIFICATION_APPROVAL_EXPIRED_NOTE, VERIFICATION_FRESH_CHECK_NOTE, paidVerificationNoticeOpen, renterVerificationNote, verificationExpired, verificationNoticeBlocked, verificationUploadNoticeClosed, verificationValidUntil } from "../shared/verificationProgress";
import { customerDiditFailureNote, customerDiditRetryAvailable, diditAddressMismatchNotes, needsDiditSessionRestart } from "../shared/diditFailureReason";
import { renterRentalActionReady } from "./lib/renterRentalActionGate";
import { hasValidPaidCheckoutTimestamp, hasValidPaidConfirmationTimestamp } from "../shared/renterRentalActionGate";
import { SOURCE_LEVEL_FENCE_READY } from "../shared/verificationSourceRollout";
import { ownerConversationUrl } from "../shared/ownerConversationRoute";
import { fetchInvoicePdf } from "./lib/fetchInvoicePdf";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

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
    if(!b?.guestEmail || b.diditProviderPendingRevision != null || b.verificationRetryPending || !paidVerificationNoticeOpen(b) || ["verified","rejected"].includes(b.idVerifyStatus))return null;
    const secret=randomBytes(32).toString("base64url");
    const secretHash=createHash("sha256").update(secret).digest("hex");
    const claim:any=await ctx.runMutation(internal.accountClaims.preparePendingVerification,{bookingId,secretHash});
    if(!claim)return null;
    const app=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
    const url=`${app}/account/access?next=verification#${encodeURIComponent(secret)}`;
    const linked = b.linkedVerification === "review" || b.linkedVerification === "in_progress";
    const reviewPending = b.idVerifyStatus === "manual_review" || b.linkedVerification === "review";
    const checksStarted = b.idVerifyStatus === "processing";
    const title=linked
      ? reminder?"Update on your shared rental verification":"Payment received — shared rental verification"
      : reviewPending
      ? reminder?"Your rental verification is still being checked":"Payment received — verification in progress"
      : checksStarted && !reminder?"Payment received — verification in progress"
        : reminder?"Reminder: complete your rental checks":"Payment received — complete your rental checks";
    const rows:Array<[string,string]>=b.lineItems.map((li:any)=>[`${displayListingTitle(li.title)} · ${day(li.start)} to ${day(li.end)}`,emailMoney(li.lineTotal)]);
    rows.push(["Payment received",emailMoney(b.total)]);
    const body=linked
      ? reviewPending
        ? "Payment received. The existing verification on your account is being checked for this rental too. No separate check is needed right now."
        : "Payment received. This rental is linked to the verification you already started. Use that existing check to finish any remaining steps; this rental is not confirmed yet."
      : reviewPending
      ? "Payment received. Your checks are in review; no action is needed unless we contact you."
      : checksStarted
        ? "Payment received. Open verification to finish any remaining steps or check your result. Your rental is not confirmed yet."
        : "Payment received. Complete verification before handover; this rental is not confirmed yet.";
    const button=linked||reviewPending?"Check verification progress":checksStarted?"Continue verification":"Complete verification";
    const html=rentalEmail({title,preview:linked?"This rental is linked to an existing verification.":reviewPending?"Your verification is being reviewed.":"Your rental still needs verification and approval.",url,button,body:`<p>${body}</p>${emailRows(rows)}<p>This private link works once and expires in 24 hours. Please do not forward it.</p>`});
    return email(ctx,claim.email,`${title} · DBC-${String(bookingId).slice(-8).toUpperCase()}`,html,undefined,undefined,deliveryKey,prepareOnly,rentalNoticeText(html,url,button));
}

export const bookingAlert = internalAction({
  args: { prepareOnly:v.optional(v.boolean()), deliveryKey:v.optional(v.string()), bookingId: v.id("bookings") },
  handler: async (ctx, { prepareOnly, deliveryKey, bookingId }) => {
    const b: any = await ctx.runQuery(internal.bookings.get, { bookingId });
    // Kept for old internal callers. Never email from a paid-but-unverified,
    // stale or expired approval; live confirmation notices use verificationEmail.
    if (!b||!b.guestEmail||b.handoverEmailAllowed!==true||!renterRentalActionReady(b)||!await sourceAllowed(ctx,bookingId)||b.idVerifyStatus!=="verified"||bookingVerificationExpired(b)) return null;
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
  args: { id: v.id("availability_waitlist"), leaseUntil: v.number() },
  handler: async (ctx, args): Promise<{sent:boolean;ambiguous?:boolean}> => {
    const a = await ctx.runQuery(internal.waitlist._dispatchCurrent, args);
    if (!a) return { sent: false, ambiguous: false };
    const app = process.env.APP_URL ?? "https://dbcinemarentals.com";
    const esc = (s:string) => s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
    const url=`${app}/gear/${encodeURIComponent(a.slug)}?start=${day(a.start)}&end=${day(a.end)}`;
    const title=displayListingTitle(a.listingTitle);
    const result=await sendBusinessMailOnTransport(ctx,a.deliveryTransport??"resend",{to:a.email,subject:`${title} is available for your dates`,html:`<h2>Your availability alert</h2><p><b>${esc(title)}</b> is available for ${day(a.start)} – ${day(a.end)}. This alert does not reserve the item; prices and stock are checked again at checkout.</p><p><a href="${url}">Review and book</a></p><p><a href="${app}/account#plans">Manage alerts</a></p>`,deliveryKey:`waitlist-availability:${a._id}`});
    return {sent:result.sent,ambiguous:result.sent?false:result.failure.ambiguous};
  },
});

/** Emails the renter when their ID-verification status changes (verified / needs-retry). */
export const verificationEmail = internalAction({
  args: { prepareOnly:v.optional(v.boolean()), deliveryKey:v.optional(v.string()), bookingId: v.id("bookings"), status: v.string() },
  handler: async (ctx, { prepareOnly, deliveryKey, bookingId, status }):Promise<any> => {
    const b: any = await ctx.runQuery(internal.bookings.get, { bookingId });
    const manualApproved=status==="manual_approved";
    const pendingResolution=paidVerificationNoticeOpen(b)&&status!=="verified"&&!manualApproved;
    const statusMatches=status==="restart_requested" ? b?.verificationRestartAvailable===true
      : manualApproved
      ? b?.manualVerificationApproved===true&&b.verificationProvider==="didit"&&hasValidPaidCheckoutTimestamp(b)&&hasValidPaidConfirmationTimestamp(b)
      : b?.idVerifyStatus===status;
    if (!b || !b.guestEmail || !statusMatches || b.verificationEmailAccountBlocked || verificationNoticeBlocked(b) || (status === "verified" || manualApproved) && b.handoverEmailAllowed!==true || (manualApproved?!["confirmed","active"].includes(b.status):!["confirmed","active"].includes(b.status)&&!pendingResolution) || status === "verified" && verificationExpired(b)) return null;
    if (status === "verified" && (!renterRentalActionReady(b)||!await sourceAllowed(ctx,bookingId))) return null;
    if (manualApproved && !await sourceAllowed(ctx,bookingId)) return null;
    if (!manualApproved && status !== "verified" && (b.diditProviderPendingRevision != null || b.verificationRetryPending)) return null;
    if (verificationUploadNoticeClosed(b, status)) return null;
    const app = process.env.APP_URL ?? "https://dbcinemarentals.com";
    const url=`${app}/account/verification/${encodeURIComponent(bookingId)}`;
    const verificationExpiry = status === "verified" ? verificationValidUntil(b) : null;
    const verificationExpiryDate = verificationExpiry != null ? new Date(verificationExpiry) : null;
    const verificationExpiryLabel = verificationExpiryDate
      ? `${new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "Europe/London" }).format(verificationExpiryDate)} at ${new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone: "Europe/London" }).format(verificationExpiryDate)} London time`
      : null;
    const verificationApprovalLabel = b.idVerificationSource === "reused_didit"
      ? "Payment and verification passed. Your previous verification was reused for this rental."
      : "Payment and verification passed.";
    const verificationValidity = verificationExpiryLabel
      ? `Your verification approval is valid for 90 days from approval, until ${verificationExpiryLabel}. Eligible rentals on this account can reuse it if it is still valid at pickup.`
      : "Check your account for your current verification status.";
    const featureLabels = { identity: "photo ID", selfie: "selfie", address: "proof of address" } as const;
    const verificationChecks = b.verificationChecks ?? {};
    if (status === "processing" && !hasVerificationDocumentConcern(verificationChecks)) return null;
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
    const declineNeedsTeam = status === "rejected" && !customerDiditRetryAvailable(status,b.verificationNote);
    const reviewReason = b.verificationNote === diditAddressMismatchNotes.manual_review
      ? "Didit flagged a mismatch on your proof of address. The team is reviewing it."
      : underReview.length ? `Didit has referred ${joinLabels(underReview)} for review.`
        : "Didit has referred your verification for review.";
    const messages:Record<string,{title:string;body:string;button:string}>={
      verified:{title:"Your rental is confirmed",body:`${verificationApprovalLabel} ${verificationValidity}`,button:"Open your rental"},
      manual_approved:{title:"Your rental is confirmed",body:"A DB Cinema team member approved this rental after a manual review. This decision applies only to this rental; it does not itself create a reusable 90-day verification pass.",button:"Open your rental"},
      manual_review:{title:"Your verification is being checked",body:b.diditProviderStatus === "Approved"
        ? `Didit returned an approval, but its latest record is missing a confirmed result for ${joinLabels(unconfirmed)}. Your rental stays pending while we reconcile the provider record. You do not need to upload again unless the verification page asks you to.`
        : `${reviewReason} No action is needed now. We’ll contact you if Didit requests a new document.`,button:"View verification status"},
      rejected:{title:"Your verification needs attention",body:declineNeedsTeam
        ? notApproved.length
          ? `Didit did not approve your ${joinLabels(notApproved)}. Message our team in your rental conversation for help.`
          : customerDiditFailureNote(b.verificationNote) || "Didit did not approve your verification. Message our team in your rental conversation for help."
        : `${customerDiditFailureNote(b.verificationNote)} Open the verification page to retry the requested steps. ${documentTips}`,
        button:declineNeedsTeam?"Message the team":"Review verification"},
      processing:needsUpdate.length
        ? {title:"A verification document needs attention",body:`Didit needs an update to ${joinLabels(needsUpdate)}. Follow the request on your verification page. ${documentTips}`,button:"Review verification"}
        : {title:"A verification document is being checked",body:`Didit flagged ${joinLabels([...underReview, ...notApproved])}. No action is needed while the check continues. Open verification for the latest status.`,button:"View verification status"},
      requires_input:{title:"Update your verification documents",body:`${renterVerificationNote(b.verificationNote,status) || `Didit needs an update to ${joinLabels(needsUpdate)}.`} Open the verification page and follow its request. ${documentTips}`,button:"Update documents"},
      canceled:{title:"Continue your verification",body:"Your verification session was cancelled. Open your rental to continue the required checks.",button:"Continue verification"},
      restart_requested:{title:"Restart your verification",body:"The team has asked you to complete a fresh verification for this rental. Open verification to start the new check.",button:"Open verification"},
    };
    const message = status === "requires_input" && renterVerificationNote(b.verificationNote, status) === VERIFICATION_FRESH_CHECK_NOTE
      ? { title: "Complete a new verification check", body: "The team has requested a new check for this rental. Open verification to begin.", button: "Open verification" }
      : status === "requires_input" && b.verificationNote === VERIFICATION_APPROVAL_EXPIRED_NOTE
      ? { title: "Renew your verification", body: VERIFICATION_APPROVAL_EXPIRED_NOTE, button: "Open verification" }
      : status === "requires_input" && needsDiditSessionRestart(b.verificationNote)
        ? { title: "Restart your verification", body: b.verificationNote, button: "Restart verification" }
        : messages[status];
    if (!message) return null;
    let detail="",attachments: Array<{filename:string;content:string}>|undefined;
    if(status==="verified"||manualApproved){
      const handovers = bookingStockLines<{ title: string; start: number; end: number; pickupTime?: string | null; returnTime?: string | null }>(b);
      if (b.fulfilment === "delivery") {
        const courierRows: Array<[string, string]> = handovers.flatMap(line => {
          const title = displayListingTitle(line.title);
          const delivery: [string, string] = [`${title} · Delivery`, `${day(line.start)} · ${line.pickupTime ?? "time to be confirmed"}`];
          const collection: [string, string] = [`${title} · Collection`, `${day(line.end)} · ${line.returnTime ?? "time to be confirmed"}`];
          return b.deliveryLegs === "round_trip" ? [delivery, collection] : [delivery];
        });
        detail += `<h2>${b.deliveryLegs === "round_trip" ? "Courier delivery and collection" : "Courier delivery"}</h2>${emailRows(courierRows)}<p>Check the courier address in your rental. All times are London local time.</p>`;
        if (!b.deliveryLegs) detail += "<p>Please confirm the return arrangements in your rental conversation.</p>";
      }
      if (rentalUsesTrafalgarMeetingPoint(b)) {
        const isReturn = b.fulfilment === "delivery";
        const rows: Array<[string, string]> = handovers.flatMap(line => {
          const title = displayListingTitle(line.title);
          const returned: [string, string] = [`${title} · Return`, `${day(line.end)} · ${line.returnTime ?? "time to be confirmed"}`];
          const collected: [string, string] = [`${title} · Pickup`, `${day(line.start)} · ${line.pickupTime ?? "time to be confirmed"}`];
          return isReturn ? [returned] : [collected, returned];
        });
        detail += `<h2>${isReturn ? "Return details" : "Pickup and return details"}</h2><p>${emailEscape(TRAFALGAR_PICKUP_ADDRESS)}</p><p>${emailEscape(TRAFALGAR_PICKUP_INSTRUCTIONS)}</p><p><a href="${emailEscape(WATERSTONES_MAP_URL)}">Open ${isReturn ? "return" : "pickup"} point in Google Maps</a></p>${emailRows(rows)}${isReturn ? "" : "<p>All times are London local time.</p>"}`;
      }
      const leoPhoneHref=LEO_SUPPORT_PHONE.replace(/[^+\d]/g,"");
      detail+=`<p>Call Leo: <a href="tel:${emailEscape(leoPhoneHref)}">${emailEscape(LEO_SUPPORT_PHONE)}</a></p>`;
      const invoice:any=await ctx.runAction(internal.invoice.invoiceEmail,{bookingId,prepareOnly:true,deliveryKey});
      if(!invoice?.attachments?.length)throw new ConvexError({code:"RENTAL_CONFIRMATION_PDF_UNAVAILABLE",message:"Verification invoice PDF is unavailable"});
      attachments=invoice.attachments;
      detail+=`<p>Your rental invoice is attached as a PDF. Gaffer can use this rental’s details and equipment list to help with your questions. Open your rental conversation and sign in with your checkout email if prompted.</p>`;
    }
    const conversation=rentalConversationUrl(String(bookingId));
    const actionUrl=status==="verified"||manualApproved||declineNeedsTeam?conversation:url,button=status==="verified"||manualApproved?"Ask Gaffer about your rental":message.button;
    const html=rentalEmail({title:message.title,preview:message.body,url:actionUrl,button,body:`<p>${emailEscape(message.body)}</p>${detail}`,helpText:"Need help? Open your rental conversation to message our team."});
    const payload={to:b.guestEmail,subject:message.title,html,text:rentalNoticeText(html,actionUrl,button),attachments,deliveryKey};
    return prepareOnly?payload:sendMail(ctx,payload);
  },
});

export const verificationReviewAlert = internalAction({
  args: { bookingId: v.id("bookings"), eventId: v.optional(v.string()) },
  handler: async (ctx, { bookingId, eventId }) => {
    if (!eventId) return;
    const notice = await ctx.runQuery(internal.adminNotifications.diditReviewEmailNotice, { bookingId, eventId });
    if (!notice) return;
    const url = `${(process.env.APP_URL ?? "https://dbcinemarentals.com").replace(/\/$/, "")}${ownerConversationUrl({ bookingId })}`;
    await sendMail(ctx, { deliveryKey:`didit-review:${bookingId}:${eventId}`, to: OWNER_EMAIL(), subject: "DB Cinema verification needs review",
      html: `<p>${emailEscape(notice.body)}</p><p><a href="${emailEscape(url)}">Open the rental in admin</a></p>` });
  },
});

/** Emails the renter when their booking is cancelled (refund or store-credit summary). */
export const cancellationEmail = internalAction({
  args: { prepareOnly:v.optional(v.boolean()), deliveryKey:v.optional(v.string()), bookingId: v.id("bookings"), mode: v.string(), refundAmount: v.number(), creditAmount: v.number() },
  handler: async (ctx, { prepareOnly, deliveryKey, bookingId, mode, refundAmount, creditAmount }): Promise<Awaited<ReturnType<typeof email>> | null> => {
    const b = await ctx.runQuery(internal.bookings.get, { bookingId });
    if (!b || b.status !== "cancelled") return null;
    // This is an action context, so it has no ctx.db. bookings.get is an
    // internal query that already resolves the renter's verified account email
    // (and returns null for an unverified linked account) into guestEmail.
    const recipient=typeof b.guestEmail==="string"&&b.guestEmail.trim()?b.guestEmail.trim():null;
    if(!recipient)return null;
    const app=process.env.APP_URL??"https://dbcinemarentals.com",url=`${app}/account?rental=${encodeURIComponent(bookingId)}#chat`;
    const rows:Array<[string,string]>=[];
    const issuedCredit = typeof b.cancellationCreditSettlement?.issuedPence === "number" ? b.cancellationCreditSettlement.issuedPence / 100 : creditAmount;
    const creditOffset = (b.cancellationCreditSettlement?.offsetPence ?? 0) / 100;
    const settlement = b.cancellationEmailSettlement;
    if (settlement !== undefined) {
      if (!settlement || settlement.mode !== mode || settlement.rentalRefundPence + settlement.securityRefundPence !== Math.round(refundAmount * 100) ||
          settlement.creditPence !== Math.round(creditAmount * 100) || !b.cancellationCreditSettlement ||
          ![b.cancellationCreditSettlement.issuedPence, b.cancellationCreditSettlement.offsetPence].every(
            amount => Number.isSafeInteger(amount) && amount >= 0,
          ) || Math.round((issuedCredit + creditOffset) * 100) !== settlement.creditPence) return null;
      if (settlement.rentalRefundPence > 0) rows.push(["Rental refund to your card", emailMoney(settlement.rentalRefundPence / 100)]);
      if (settlement.securityRefundPence > 0) rows.push(["Refundable security to your card", emailMoney(settlement.securityRefundPence / 100)]);
      if (issuedCredit > 0) rows.push(["Account credit added", emailMoney(issuedCredit)]);
      if (creditOffset > 0) rows.push(["Applied to previous membership credit reversal", emailMoney(creditOffset)]);
      const cardStatus = refundAmount <= 0 ? "No card refund is due."
        : settlement.providerStatus === "succeeded" ? "Your card refund has been sent to the original payment method. Bank processing times vary."
        : settlement.providerStatus === "attention" ? "Your card refund needs review. We’ll update you in your rental conversation."
        : settlement.providerStatus === "awaiting_approval" ? "Your card refund is awaiting approval."
        : "Your card refund is processing.";
      const holdStatus = settlement.holdStatus === "pending" || settlement.holdStatus === "attention"
        ? "<p>Any separate card authorisation release is still being checked.</p>" : "";
      return email(ctx,recipient,"Your DB Cinema booking is cancelled",rentalEmail({title:"Booking cancelled",preview:"Your cancellation and settlement summary.",url,button:"View cancellation",
        body:`<p>DB Cinema cancelled your rental.</p>${emailRows(rows)}<p>${cardStatus}</p>${holdStatus}`}),undefined,undefined,deliveryKey,prepareOnly);
    }
    if(refundAmount>0)rows.push([mode==="no_refund"||mode==="credit"?"Separately refundable security to original payment method":"Refund to original payment method",emailMoney(refundAmount)]);
    if(issuedCredit>0)rows.push([mode==="credit"?"Account credit added":"Account credit restored",emailMoney(issuedCredit)]);
    if(creditOffset>0)rows.push(["Applied to previous membership credit reversal",emailMoney(creditOffset)]);
    const detail=mode==="credit"?`<p>${issuedCredit>0 ? `The credit shown is available for future rentals for ${CANCELLATION_CREDIT_DAYS} days. ` : ""}No rental cash refund is issued for the amount settled as credit. Any separately refundable security shown above is returned to the original payment method; bank processing times vary.</p>`:mode==="refund"?(refundAmount>0?"<p>Your refund is returned to the original payment method. Bank processing times vary.</p>":"<p>No cash refund is due under this cancellation.</p>"):mode==="no_refund"?`<p>No rental refund or account credit is due under the accepted terms. Any separately refundable security shown above is returned to the original payment method; bank processing times vary.</p>`:"<p>No payment was taken, so there is no payment to refund.</p>";
    return email(ctx,recipient,"Your DB Cinema booking is cancelled",rentalEmail({title:"Booking cancelled",preview:"Your cancellation and settlement summary.",url,button:"View cancellation",body:`<p>Your rental request has been cancelled.</p>${emailRows(rows)}${detail}<p>Any uncaptured card authorisation is released separately.</p>`}),undefined,undefined,deliveryKey,prepareOnly);
  },
});

/** Emails the renter when a reschedule/extend is applied. */
export const changeEmail = internalAction({
  args: { bookingId: v.id("bookings"), kind: v.string(), detail: v.optional(v.string()), expectedAccountId: v.optional(v.id("accounts")), expectedRecipientEmail: v.optional(v.string()), rescheduleDates: v.optional(v.string()), rescheduleMessageId: v.optional(v.id("messages")), extensionId: v.optional(v.id("booking_change_requests")), extensionEmailAttempt: v.optional(v.number()), refundId: v.optional(v.id("rental_refunds")), expectedRefundStatus: v.optional(v.union(v.literal("pending"), v.literal("succeeded"), v.literal("failed"))) },
  handler: async (ctx, args) => {
    const { bookingId, kind, detail, expectedAccountId, expectedRecipientEmail, rescheduleDates, rescheduleMessageId, extensionId, extensionEmailAttempt = 0, refundId, expectedRefundStatus } = args;
    if (kind === "rescheduled" && (!expectedAccountId || !rescheduleDates || !rescheduleMessageId || refundId || expectedRefundStatus)) return;
    if (kind === "extended" && (!expectedAccountId || !extensionId || rescheduleMessageId || refundId || expectedRefundStatus)) return;
    const retryExtensionEmail = async () => {
      if (!extensionId || extensionEmailAttempt >= 2) return false;
      const delay = extensionEmailAttempt === 0 ? 60_000 : 5 * 60_000;
      await ctx.scheduler.runAfter(delay, internal.notify.changeEmail, { ...args, extensionEmailAttempt: extensionEmailAttempt + 1 });
      return true;
    };
    if (expectedRefundStatus && (!refundId || !await ctx.runQuery(internal.rentalOperations.refundEmailStatusCurrent, {
      bookingId, refundId, expectedStatus: expectedRefundStatus,
    }))) return;
    const recipient: any = await ctx.runQuery(internal.rentalOperations.changeRecipient, { bookingId, ...(expectedAccountId ? { expectedAccountId } : {}), ...(expectedRecipientEmail !== undefined ? { expectedRecipientEmail } : {}) });
    if (!recipient) {
      if (refundId && (expectedAccountId || expectedRecipientEmail !== undefined)) await ctx.runMutation(internal.rentalOperations.alertRefundContactChange, { bookingId, refundId });
      return;
    }
    const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
    const app = process.env.APP_URL ?? "https://dbcinemarentals.com";
    const subj = kind === "rescheduled" ? "Your Db Cinema rental has been rescheduled" : "Your Db Cinema rental was updated";
    const extensionDocument = extensionId && expectedAccountId ? await ctx.runQuery(internal.rentalExtensions.extensionEmailDocument,
      { bookingId, extensionId, accountId: expectedAccountId }) : null;
    if (extensionId && !extensionDocument) return;
    const reportExtensionEmailFailure = async (reason: "pdf" | "transport") => {
      if (!extensionId || !expectedAccountId || !extensionDocument) return;
      await ctx.runMutation(internal.emailInbox.reportExtensionEmailFailure, {
        bookingId, extensionId, expectedAccountId, extensionInvoiceSnapshot: extensionDocument.snapshot, reason,
      });
    };
    let attachments: { filename: string; content: string }[] | undefined;
    if (extensionId && extensionDocument?.invoiceNumber) {
      try {
        const secret = process.env.INVOICE_SECRET;
        if (!secret) throw Error("Extension invoice rendering is not configured.");
        const pdf = await fetchInvoicePdf(`${app}/api/invoice/${encodeURIComponent(bookingId)}?phase=extension&extensionId=${encodeURIComponent(extensionId)}`, secret);
        attachments = [{ filename: `${extensionDocument.invoiceNumber}.pdf`, content: pdf.toString("base64") }];
      } catch (error) {
        if (await retryExtensionEmail()) return;
        await reportExtensionEmailFailure("pdf");
        throw error;
      }
    }
    const html = `<h2>Rental updated</h2><p>Your rental has been <b>${escape(kind)}</b>${detail ? ` — ${escape(detail)}` : ""}.</p>${attachments ? "<p>Your supplementary invoice is attached.</p>" : ""}<p>See it any time in <a href="${app}/account?rental=${encodeURIComponent(bookingId)}#chat">your account</a>.</p>`;
    const deliveryKey = createHash("sha256")
      .update(`${String(bookingId)}\n${recipient.email.trim().toLowerCase()}\n${kind}\n${detail ?? ""}`)
      .update(expectedRefundStatus && refundId ? `\n${refundId}\n${expectedRefundStatus}` : "")
      .update(rescheduleMessageId ? `\n${expectedAccountId}\n${rescheduleMessageId}` : "")
      .digest("hex");
    const delivery = await sendRentalContextEmail(ctx, bookingId, extensionId ? `rental-change:extension-${extensionId}` : `rental-change:${deliveryKey}`, {
      to: recipient.email,
      subject: subj,
      html,
      ...(attachments ? { attachments } : {}),
    }, expectedAccountId, extensionId && extensionDocument ? { extensionId, extensionInvoiceSnapshot: extensionDocument.snapshot } : rescheduleDates && rescheduleMessageId ? { rescheduleDates, rescheduleMessageId }
      : expectedRefundStatus && refundId ? { refundId, status: expectedRefundStatus } : undefined);
    if (delivery.state === "failed" && !await retryExtensionEmail()) await reportExtensionEmailFailure("transport");
  },
});

export const priceAdjustmentReceipt = internalAction({
  args: { bookingId: v.id("bookings"), adjustmentId: v.id("rental_price_adjustments") },
  handler: async (ctx, { bookingId, adjustmentId }) => {
    const context: any = await ctx.runQuery(internal.rentalPriceState.context, { id: adjustmentId });
    const adjustment = context?.request;
    if (!adjustment || context?.booking?._id !== bookingId || adjustment.bookingId !== bookingId ||
      adjustment.status !== "applied" || !adjustment.sessionId || !adjustment.paymentIntentId || !adjustment.paidAt ||
      !adjustment.acceptedEmail || !Number.isFinite(adjustment.delta) || adjustment.delta <= 0 ||
      !Number.isFinite(adjustment.newTotal)) return;
    const charges = context.booking.priceAdjustmentCharges?.filter((charge: any) => charge.id === adjustmentId) ?? [];
    if (charges.length !== 1 || charges[0].invoice || charges[0].lineTotal !== adjustment.delta) return;
    const recipient = await ctx.runQuery(internal.rentalOperations.changeRecipient, {
      bookingId, expectedAccountId: adjustment.accountId, expectedRecipientEmail: adjustment.acceptedEmail.trim().toLowerCase(),
    });
    if (!recipient) return;
    const url = rentalConversationUrl(String(bookingId));
    const paid = emailMoney(adjustment.delta);
    const revised = emailMoney(adjustment.newTotal);
    const button = "Open rental conversation";
    const html = rentalEmail({
      title: "Additional rental payment received",
      preview: `We received your additional rental payment of ${paid}.`,
      url, button,
      body: `<p>Your additional payment is confirmed. Your team is reviewing the supplementary invoice.</p>${emailRows([["Additional payment", paid], ["Revised rental payment", revised]])}`,
    });
    await sendRentalContextEmail(ctx, bookingId, `rental-invoice:price-receipt-${adjustmentId}`, {
      to: recipient.email, subject: "Additional rental payment received", html, text: rentalNoticeText(html, url, button),
    }, adjustment.accountId);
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
  args: { contactId: v.id("contact_messages"), name: v.string(), email: v.string(), message: v.string(), threadId: v.optional(v.id("email_threads")), inboundId: v.optional(v.id("email_messages")), attempt: v.optional(v.number()) },
  handler: async (ctx, a) => {
    const attempt = a.attempt ?? 0;
    const contactTarget = { id: a.contactId, ...(a.threadId ? { threadId: a.threadId } : {}), ...(a.inboundId ? { inboundId: a.inboundId } : {}) };
    if (!await ctx.runQuery(internal.contact.autoReplyCurrent, contactTarget)) return { ok: true, skipped: true };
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
    if (!await ctx.runQuery(internal.contact.autoReplyCurrent, contactTarget)) return { ok: true, skipped: true };
    if (retryable && attempt < 3) {
      await ctx.scheduler.runAfter([120_000, 300_000, 900_000][attempt], internal.notify.contactAutoReply, { ...a, attempt: attempt + 1 });
      return { ok: false, retrying: true };
    }
    const alert = await ctx.runMutation(internal.contact.alertGafferReplyFailure, { id: a.contactId });
    if (!alert) return { ok: true, skipped: true };
    try {
      await email(ctx, process.env.OWNER_EMAIL?.trim() || CONTACT_EMAIL, "Website message needs a reply", `<p>Gaffer could not complete a reply to a contact-form enquiry.</p>${a.threadId ? `<p><a href="${esc(`${baseUrl}${ownerConversationUrl({ emailThreadId: String(a.threadId) })}`)}">Open the email conversation</a></p>` : ""}<p>Contact ID: ${esc(a.contactId)}</p>`, undefined, undefined, `contact-failed:${a.contactId}`);
    } catch {
      console.error("[contact] owner email alert failed; the durable admin alert remains active");
    }
    if (secret && a.threadId && a.inboundId && await ctx.runQuery(internal.contact.autoReplyCurrent, contactTarget)) {
      try {
        const fallback: any = await ctx.runAction(api.emailInbox.sendAssistantReply, {
          secret,
          threadId: a.threadId,
          inboundId: a.inboundId,
          text: "Thanks, we received your message. Gaffer could not finish a reply just now. Our team has been alerted and will follow up by email. You can reply to this email to add details.",
          humanRequested: false,
          resolvedInquiry: false,
        });
        if ((fallback?.ok === true && fallback?.superseded !== true) || fallback?.duplicate === true) {
          await ctx.runMutation(internal.contact.markAutoHandled, { id: a.contactId });
        } else if (fallback?.uncertain || fallback?.busy || fallback?.superseded) {
          console.error("[contact] central fallback reply is pending, superseded, or uncertain; no second message will be sent");
        } else {
          console.error("[contact] central fallback reply was not sent; the owner alert remains active");
        }
      } catch {
        console.error("[contact] central fallback acknowledgement could not be completed; owner alert remains active");
      }
    }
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
  handler: async (ctx, a): Promise<{ ok: boolean; skipped?: boolean; retrying?: boolean; escalated?: boolean }> => {
    const scope = {
      threadId: a.threadId,
      inboundId: a.inboundId,
      outboundId: a.outboundId,
    };
    const context = await ctx.runQuery(internal.emailInbox.resolvedSummaryContext, scope);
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
      url: `${app}${ownerConversationUrl({ emailThreadId: String(thread._id) })}`,
      button: "Open email conversation",
      helpText: "No follow-up is pending unless you choose to review the conversation.",
      body: `<p><strong>Customer:</strong> ${emailEscape(thread.name || "Renter")} &lt;${emailEscape(thread.email)}&gt;</p><p><strong>Subject:</strong> ${emailEscape(thread.subject)}</p>${messageBlock("Customer asked", inbound.text)}${messageBlock("Gaffer replied", outbound.text)}`,
    });
    const deliveryKey = `gaffer-resolved:${String(thread._id)}:${String(inbound._id)}`;
    const delivery = await sendMailWithOutcome(ctx, { to: OWNER_EMAIL(), subject: subjectLine, html, deliveryKey });
    if (delivery.sent) return { ok: true };
    if (!await ctx.runQuery(internal.emailInbox.resolvedSummaryContext, scope)) return { ok: false, skipped: true };

    const attempt = Math.max(0, Math.floor(a.attempt ?? 0));
    const delays = [120_000, 300_000, 900_000];
    if (!delivery.failure.ambiguous && attempt < delays.length) {
      await ctx.scheduler.runAfter(delays[attempt], internal.notify.emailResolvedSummary, { ...a, attempt: attempt + 1 });
      return { ok: false, retrying: true };
    }
    console.error("[email] Gaffer resolution summary could not be delivered", String(thread._id));
    const escalated = await ctx.runMutation(internal.emailInbox.alertResolvedSummaryFailure, {
      ...scope, uncertain: delivery.failure.ambiguous,
    });
    return { ok: false, escalated };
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
  handler: async (ctx, args) => {
    const inboundId = args.inboundId;
    const currentAlert = () => ctx.runQuery(internal.emailInbox.currentHumanRequestAlert, { inboundId });
    const a = await currentAlert();
    if (!a) return;
    const attempt = Math.max(1, Math.min(3, Math.floor(args.attempt ?? 1)));
    const subject = `URGENT: Human requested — ${a.subject.slice(0, 160)}`;
    const app = (process.env.APP_URL ?? "https://dbcinemarentals.com").replace(/\/$/, "");
    const openThread = `<a href="${esc(`${app}${ownerConversationUrl({ emailThreadId: a.emailThreadId })}`)}">Open customer email</a>`;
    const html = `<p><b>A customer requested a human reply.</b></p><p>From: ${esc(a.email)}<br/>Subject: ${esc(a.subject)}</p><p>${openThread}</p><blockquote>${esc(a.body).replace(/\n/g, "<br/>")}</blockquote>`;
    let delivery: Awaited<ReturnType<typeof sendMailWithOutcome>>;
    try {
      delivery = await sendMailWithOutcome(ctx, {
        to: OWNER_EMAIL(),
        subject,
        html,
        deliveryKey: `human-request:${inboundId}`,
      });
    } catch {
      delivery = { sent: false as const, failure: { provider: "none" as const, code: "unexpected_sender_error" as const, ambiguous: false } };
      console.error("[email/human-alert] delivery attempt failed with an unexpected sender error");
    }

    if (!await currentAlert()) return;

    if (delivery.sent) {
      await telegram(`🚨 <b>URGENT — customer requested a human</b>\nSubject: ${esc(a.subject)}\n${openThread}`);
      return;
    }

    const failureSummary = formatMailFailure(delivery.failure);
    console.error(`[email/human-alert] business inbox delivery failed on attempt ${attempt}/3 (${delivery.failure.provider}:${delivery.failure.code}${delivery.failure.httpStatus ? `:${delivery.failure.httpStatus}` : ""})`);

    // Gmail's durable send ledger marks an ambiguous dispatch as uncertain;
    // re-running the same action cannot safely send it again. Alert the team
    // immediately so they can check Gmail before attempting any manual resend.
    if (delivery.failure.provider === "gmail" && delivery.failure.ambiguous) {
      await telegram(`🚨 <b>URGENT — human request email status unclear</b>\nSubject: ${esc(a.subject)}\n${esc(failureSummary)}\nCheck the outbound Gmail folder before taking action. The request remains in the admin inbox.\n${openThread}`);
      return;
    }

    if (attempt < 3) {
      await ctx.runMutation(internal.emailInbox.scheduleHumanRequestAlertRetry, {
        email: a.email,
        subject: a.subject,
        body: a.body,
        inboundId,
        failedAttempt: attempt,
      });
      return;
    }

    await telegram(`🚨 <b>URGENT — human request email failed</b>\nSubject: ${esc(a.subject)}\nFailed after ${attempt} attempts. Last issue: ${esc(failureSummary)}\nThe request remains in the admin inbox.\n${openThread}`);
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
    if (!backgroundJobsEnabled()) return;
    const feed: any[] = await ctx.runQuery(internal.bookings.remindersFeed, {});
    const { today, tomorrow } = rentalReminderDates(Date.now());
    let queued = 0;
    let needsAttention = 0;
    for (const b of feed) {
      const startDay = new Date(b.start).toISOString().slice(0, 10);
      const endDay = new Date(b.end).toISOString().slice(0, 10);
      const windows = [
        { kind:"pickup_reminder", label:"Pickup", days:b.pickupDays, fallback:startDay, day:tomorrow, time:b.pickupTime },
        { kind:"return_reminder", label:"Return", days:b.returnDays, fallback:endDay, day:today, time:b.returnTime },
      ] as const;
      for (const window of windows) {
        if (!(window.days ?? [window.fallback]).includes(window.day)) continue;
        let accepted: boolean;
        try {
          const result: { queued: boolean } = await ctx.runMutation(internal.rentalEmailDelivery.queueReminder,{
            bookingId:b._id,kind:window.kind,...(window.days?{reminderDay:window.day}:{}),
          });
          accepted = result.queued;
        } catch {
          needsAttention++;
          try {
            await ctx.runMutation(internal.rentalEmailDelivery.reportReminderQueueFailure,{
              bookingId:b._id,kind:window.kind,reminderDay:window.day,
            });
          } catch {
            console.error("Could not record rental email reminder queue failure", {bookingId:b._id,kind:window.kind});
          }
          continue;
        }
        if (accepted) {
          queued++;
          await telegram(`⏰ <b>${window.label} reminder queued</b>\n${esc(b.guestEmail)} ${esc(window.time ?? "")}\n${esc(b.summary)}`);
        }
      }
    }
    return { checked: feed.length, queued, ...(needsAttention ? {needsAttention} : {}) };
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
