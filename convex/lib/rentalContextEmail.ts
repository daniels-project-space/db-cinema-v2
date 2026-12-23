import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { mailAttachmentContentType } from "../../shared/mailAttachmentMime";
import { sendBusinessMailTracked, type MailInput } from "./mailer";

type RentalContextEmailResult = {
  sent: boolean;
  state: "sent" | "failed" | "uncertain" | "busy" | "untracked";
};

export type RefundNoticeFence = {
  refundId: Id<"rental_refunds">;
  status: "pending" | "succeeded" | "failed";
};
type RentalContextEmailFence = RefundNoticeFence |
  { rescheduleDates: string; rescheduleMessageId: Id<"messages"> } |
  { swapAdjustment: { receiptId: Id<"rental_swap_adjustment_receipts">; claimAt: number } } |
  { deliveryAdjustment: { receiptId: Id<"rental_delivery_receipts">; claimAt: number; documentSnapshot: string } } |
  { extensionId: Id<"booking_change_requests">; extensionInvoiceSnapshot: string } |
  { activeExchangeAdjustment: { receiptId: Id<"active_exchange_adjustment_receipts">; claimAt: number } } |
  { downgradeAdjustment: { receiptId: Id<"active_exchange_downgrade_adjustment_receipts">; claimAt: number } };

export async function sendPinnedBusinessMail(ctx:any,transport:"gmail"|"resend",mail:MailInput,returnStatement?:{bookingId:Id<"bookings">;generation:number;statementSnapshot:string}):Promise<{sent:boolean;ambiguous?:boolean;resendEmailId?:string;gmailMessageId?:string;gmailThreadId?:string;gmailRfcMessageId?:string}> {
  if(transport!=="gmail")return sendBusinessMailTracked(mail);
  const attachments=mail.attachments??[];
  if(typeof mail.replyTo!=="string"||!mail.deliveryKey||attachments.reduce((size,attachment)=>size+(attachment.content?.length??0),0)>20_000_000||attachments.some(attachment=>!!attachment.path||!attachment.filename||/[\r\n]/.test(attachment.filename)||typeof attachment.content!=="string"||!attachment.content||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(attachment.content)))return {sent:false,ambiguous:false};
  try {
    const gmailAttachments = attachments.map(attachment => {
      const contentType = mailAttachmentContentType(attachment.filename, attachment.contentType);
      return { filename:attachment.filename, content:attachment.content!, ...(contentType ? { contentType } : {}) };
    });
    const receipt:any=await ctx.runAction((internal as any).gmailTransport.send,{mail:{deliveryKey:mail.deliveryKey,to:mail.to,subject:mail.subject,html:mail.html,...(mail.text!==undefined?{text:mail.text}:{}),replyTo:mail.replyTo,...(mail.cc?.length?{cc:mail.cc}:{}),...(mail.inReplyTo?{inReplyTo:mail.inReplyTo}:{}),...(mail.references?.length?{references:mail.references}:{}),...(gmailAttachments.length?{attachments:gmailAttachments}:{})},...(returnStatement?{returnStatement}:{})});
    if(receipt.status==="accepted"&&receipt.providerMessageId)return {sent:true,ambiguous:false,gmailMessageId:receipt.providerMessageId,gmailThreadId:receipt.providerThreadId,gmailRfcMessageId:receipt.messageId};
    return {sent:false,ambiguous:receipt.status!=="failed_before_dispatch"};
  }catch{return {sent:false,ambiguous:true};}
}

export function auditMessageText(mail: MailInput) {
  const rendered = mail.text?.trim() || mail.html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return rendered
    .replace(/https?:\/\/[^\s<>"')\]]+/gi, "[link omitted]")
    .replace(/\b((?:(?:verification|sign[ -]?in|login|one[- ]time|access|recovery)\s+)?(?:code|token|key|secret)\s*[:#=]\s*)[A-Za-z0-9._~+-]{4,}\b/gi, "$1[redacted]")
    .replace(/\s+\n/g, "\n")
    .trim()
    .slice(0, 12_000);
}

/**
 * Sends a booking-bound transactional message only after the exact booking,
 * current renter address, reply capability and durable inbox row are claimed.
 * Never falls back to a sender-only support email when that association fails.
 */
export async function sendRentalContextEmail(
  ctx: any,
  bookingId: any,
  deliveryKey: string,
  mail: MailInput,
  expectedAccountId?: Id<"accounts">,
  fence?: RentalContextEmailFence,
  currentBeforeSend?: () => Promise<boolean>,
): Promise<RentalContextEmailResult> {
  const text = auditMessageText(mail);
  const prepared: any = await ctx.runMutation(internal.emailInbox.prepareRentalContextEmail, {
    bookingId,
    ...(expectedAccountId ? { expectedAccountId } : {}),
    ...(fence ? "refundId" in fence ? { refundNotice: fence } : fence : {}),
    deliveryKey,
    recipientEmail: mail.to,
    subject: mail.subject,
    text,
  });
  if (!prepared?.ok) return { sent: false, state: "untracked" };
  if (prepared.state === "sent") return { sent: true, state: "sent" };
  if (prepared.state !== "claimed") return { sent: false, state: prepared.state };

  const rescheduleStale = fence && "rescheduleMessageId" in fence && !await ctx.runQuery(internal.emailInbox.beforeRentalRescheduleEmail, {
    bookingId, expectedAccountId, ...fence, providerId: prepared.providerId, recipientEmail: mail.to,
  });
  const swapStale = fence && "swapAdjustment" in fence && !await ctx.runQuery(internal.emailInbox.beforeRentalSwapAdjustmentEmail, {
    bookingId, ...fence.swapAdjustment, providerId: prepared.providerId, recipientEmail: mail.to,
  });
  const deliveryStale = fence && "deliveryAdjustment" in fence && !await ctx.runQuery(internal.emailInbox.beforeRentalDeliveryAdjustmentEmail, {
    bookingId, ...fence.deliveryAdjustment, providerId: prepared.providerId, recipientEmail: mail.to,
  });
  const extensionStale = fence && "extensionId" in fence && (!expectedAccountId || !await ctx.runQuery(internal.emailInbox.beforeRentalExtensionEmail, {
    bookingId, expectedAccountId, ...fence, providerId: prepared.providerId, recipientEmail: mail.to,
  }));
  const downgradeStale = fence && "downgradeAdjustment" in fence && !await ctx.runQuery(internal.emailInbox.beforeRentalDowngradeAdjustmentEmail, {
    bookingId, ...fence.downgradeAdjustment, providerId:prepared.providerId, recipientEmail:mail.to,
  });
  if (rescheduleStale || swapStale || deliveryStale || extensionStale || downgradeStale ||
      currentBeforeSend && !await currentBeforeSend()) {
    await ctx.runMutation(internal.emailInbox.finishRentalContextEmail, { bookingId, providerId: prepared.providerId, result: "suppressed" });
    return { sent: false, state: "untracked" };
  }

  const sent = await sendPinnedBusinessMail(ctx,prepared.transport??"resend",{
    ...mail,
    deliveryKey: prepared.providerId,
    replyTo: prepared.replyTo,
  });
  const result = sent.sent ? "sent" : sent.ambiguous ? "uncertain" : "failed";
  const recorded = await ctx.runMutation(internal.emailInbox.finishRentalContextEmail, {
    bookingId,
    providerId: prepared.providerId,
    result,
    ...(sent.resendEmailId ? { resendEmailId: sent.resendEmailId } : {}),
    ...("gmailMessageId" in sent && sent.gmailMessageId?{gmailMessageId:sent.gmailMessageId}:{}),...("gmailThreadId" in sent && sent.gmailThreadId?{gmailThreadId:sent.gmailThreadId}:{}),...("gmailRfcMessageId" in sent && sent.gmailRfcMessageId?{gmailRfcMessageId:sent.gmailRfcMessageId}:{}),
  });
  if (!recorded) return { sent: false, state: "uncertain" };
  return { sent: sent.sent, state: result };
}
