"use node";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { sendBusinessMailTracked, type MailInput } from "./lib/mailer";
import { auditMessageText } from "./lib/rentalContextEmail";
import { createCipheriv,createDecipheriv,createHash,createHmac,randomBytes } from "node:crypto";
import { preparePaidVerificationEmail } from "./notify";
import { sendGmail } from "./gmailTransport";
function privatePayloadKey() {
 const value=process.env.PRIVATE_VERIFICATION_PAYLOAD_KEY_V1??"",key=Buffer.from(value,"base64");
 if(key.length!==32||key.toString("base64")!==value)throw Error("Private verification email key is unavailable");
 return key;
}
function sealPrivatePayload(payload:MailInput,deliveryId:string) {
 const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",privatePayloadKey(),nonce);cipher.setAAD(Buffer.from(`verification-email-v1:${deliveryId}`));
 const encrypted=Buffer.concat([cipher.update(JSON.stringify(payload),"utf8"),cipher.final()]);
 return JSON.stringify({version:1,nonce:nonce.toString("base64"),tag:cipher.getAuthTag().toString("base64"),ciphertext:encrypted.toString("base64")});
}
function openPrivatePayload(value:string,deliveryId:string):MailInput {
 const envelope=JSON.parse(value);if(envelope.version!==1||typeof envelope.nonce!=="string"||typeof envelope.tag!=="string"||typeof envelope.ciphertext!=="string")throw Error("Invalid private verification email");
 const nonce=Buffer.from(envelope.nonce,"base64"),tag=Buffer.from(envelope.tag,"base64");if(nonce.length!==12||tag.length!==16)throw Error("Invalid private verification email");
 const cipher=createDecipheriv("aes-256-gcm",privatePayloadKey(),nonce);cipher.setAAD(Buffer.from(`verification-email-v1:${deliveryId}`));cipher.setAuthTag(tag);
 return JSON.parse(Buffer.concat([cipher.update(Buffer.from(envelope.ciphertext,"base64")),cipher.final()]).toString("utf8"));
}
function verificationSecretHash(html:string) {
 const links=[...html.matchAll(/href=["']([^"']+)["']/gi)].flatMap(match=>{
  try{const url=new URL(match[1].replace(/&amp;/g,"&"));return url.pathname==="/account/access"&&/^#[A-Za-z0-9_-]{43}$/.test(url.hash)?[url.hash.slice(1)]:[];}catch{return [];}
 });
 return links.length===1?createHash("sha256").update(links[0]).digest("hex"):null;
}
export const deliver=internalAction({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number()},handler:async(ctx,a):Promise<void>=>{
  let row=await ctx.runQuery(internal.rentalEmailDelivery.ready,a);
  if(!row&&await ctx.runMutation(internal.rentalEmailDelivery.deferReviewIfNotDueForDelivery,a))return;
  if(row?.transport==="gmail" && ["paid_verification","verification_reminder"].includes(row.kind) && row.privateVerificationPayloadVersion!==1){
    await ctx.runMutation(internal.rentalEmailDelivery.finish,{...a,result:"uncertain"});return;
  }
  let result:"sent"|"retry"|"skipped"|"uncertain"="skipped";
  let providerMessageId:string|undefined;
  let gmailMessageId:string|undefined,gmailThreadId:string|undefined,gmailRfcMessageId:string|undefined;
  let noticeSubject:string|undefined,noticeMessageId:string|undefined,noticeTransport:"gmail"|"resend"|undefined;
  let sendStarted=false,missingReceiptPdf=false;
  if(row)try{
    let storageId=row.payloadStorageId;
    if(!storageId){
      if(row.privateVerificationPayloadVersion===1)privatePayloadKey();
      let payload:MailInput|null;
      const args={prepareOnly:true,deliveryKey:row.key,bookingId:row.bookingId};
      if(row.kind==="payment")payload=await ctx.runAction(internal.notify.bookingAlert,args) as MailInput|null;
      else if(row.kind==="paid_verification"||row.kind==="verification_reminder")payload=row.privateVerificationPayloadVersion===1?await preparePaidVerificationEmail(ctx,{...args,reminder:row.kind==="verification_reminder"}) as MailInput|null:await ctx.runAction(internal.notify.paidVerificationEmail,{...args,reminder:row.kind==="verification_reminder"}) as MailInput|null;
      else if(row.kind==="receipt"){
        payload=await ctx.runAction(internal.invoice.invoiceEmail,args) as MailInput|null;
        if(payload && !payload.attachments?.length){
          await ctx.runMutation(internal.rentalEmailDelivery.finish,{...a,result:"retry",missingReceiptPdf:true});return;
        }
      }
      else if(row.kind==="verification")payload=await ctx.runAction(internal.notify.verificationEmail,{...args,status:row.verificationStatus!}) as MailInput|null;
      else if(row.kind==="time_change")payload=await ctx.runAction(internal.notify.timeChangeEmail,{...args,detail:row.changeDetail!,changeKind:row.changeKind}) as MailInput|null;
      else if(row.kind==="pickup_reminder"||row.kind==="return_reminder")payload=await ctx.runAction(internal.notify.rentalReminderEmail,{bookingId:row.bookingId,kind:row.kind==="pickup_reminder"?"pickup":"return",deliveryKey:row.key,prepareOnly:true,...(row.reminderDay?{reminderDay:row.reminderDay}:{})}) as MailInput|null;
      else if(row.kind==="review")payload=await ctx.runAction(internal.reviewFollowUp.prepareEmail,{bookingId:row.bookingId,deliveryKey:row.key}) as MailInput|null;
      else if(row.kind==="cancellation_choice")payload=await ctx.runAction(internal.operatorCancellation.prepareEmail,{bookingId:row.bookingId,deliveryKey:row.key}) as MailInput|null;
      else if(row.kind==="refund_invoice")payload=await ctx.runAction(internal.invoice.invoiceEmail,{...args,refundId:row.refundId}) as MailInput|null;
      else if(row.kind==="price_adjustment_invoice")payload=await ctx.runAction(internal.invoice.priceAdjustmentEmail,{
        bookingId: row.bookingId, adjustmentId: row.priceAdjustmentId!, expectedRecipientEmail: row.recipientEmail!, deliveryKey: row.key,
      }) as MailInput|null;
      else payload=await ctx.runAction(internal.notify.cancellationEmail,{...args,mode:row.mode!,refundAmount:row.refundAmount!,creditAmount:row.creditAmount!}) as MailInput|null;
      if(payload && row.plainTextVersion!==1 && ["payment","paid_verification","verification_reminder","verification"].includes(row.kind)) delete payload.text;
      if(payload){
        const storedPayload=row.privateVerificationPayloadVersion===1?sealPrivatePayload(payload,String(a.deliveryId)):JSON.stringify(payload);
        const candidate=await ctx.storage.store(new Blob([storedPayload],{type:"application/json"}));
        storageId=(await ctx.runMutation(internal.rentalEmailDelivery.prepare,{...a,storageId:candidate,recipientEmail:payload.to,promotional:payload.promotional,cleanReturnRequired:payload.cleanReturnRequired,...((payload as MailInput & {reminderSnapshot?:string}).reminderSnapshot?{reminderSnapshot:(payload as MailInput & {reminderSnapshot:string}).reminderSnapshot}:{})}))??undefined;
        if(storageId!==candidate)await ctx.storage.delete(candidate);
      }
    }
    // Recheck the lease, status and permanent recipient after rendering the PDF.
    row=await ctx.runQuery(internal.rentalEmailDelivery.ready,a);
    if(!row&&await ctx.runMutation(internal.rentalEmailDelivery.deferReviewIfNotDueForDelivery,a))return;
    if(row?.transport==="gmail" && ["paid_verification","verification_reminder"].includes(row.kind) && row.privateVerificationPayloadVersion!==1){
      await ctx.runMutation(internal.rentalEmailDelivery.finish,{...a,result:"uncertain"});return;
    }
    if(storageId && row){
      const blob=await ctx.storage.get(storageId);if(!blob)throw Error("Prepared email unavailable");
      const storedPayload=await blob.text();const payload=row.privateVerificationPayloadVersion===1?openPrivatePayload(storedPayload,String(a.deliveryId)):JSON.parse(storedPayload) as MailInput;
      const confirmation = row.kind==="verification" && ["verified","manual_approved"].includes(row.verificationStatus??"");
      if((row.kind==="receipt"||confirmation)&&!payload.attachments?.length){
        // A legacy payload may already have reached the provider under this key.
        // Do not change its contents and risk a second email during recovery.
        await ctx.runMutation(internal.rentalEmailDelivery.finish,{...a,result:"uncertain",missingReceiptPdf:true});return;
      }
      const verificationNotice=["paid_verification","verification_reminder"].includes(row.kind);
      const secretHash=verificationNotice?verificationSecretHash(payload.html):null;
      if(verificationNotice&&(!secretHash||!await ctx.runQuery(internal.rentalEmailDelivery.preparedVerificationClaimValid,{...a,secretHash,recipientEmail:payload.to}))){
        if(await ctx.runMutation(internal.rentalEmailDelivery.deferReviewIfNotDueForDelivery,a))return;
        await ctx.runMutation(internal.rentalEmailDelivery.finish,{...a,result:"uncertain"});return;
      }
      const centralThread=await ctx.runMutation(internal.emailInbox.prepareRentalEmailThread,{
        deliveryId:a.deliveryId,generation:a.generation,recipientEmail:payload.to,subject:payload.subject,text:auditMessageText(payload),
      });
      if(!centralThread?.ok)result="skipped";
      else if(centralThread.busy)return;
      else if(centralThread.uncertain)result="uncertain";
      else if("alreadySent" in centralThread && centralThread.alreadySent){result="sent";providerMessageId=centralThread.resendEmailId;gmailMessageId=centralThread.gmailMessageId;gmailThreadId=centralThread.gmailThreadId;gmailRfcMessageId=centralThread.gmailRfcMessageId;}
      else{
        if(centralThread.replyTo)payload.replyTo=centralThread.replyTo;
        if(verificationNotice&&!await ctx.runQuery(internal.rentalEmailDelivery.preparedVerificationClaimValid,{...a,secretHash:secretHash!,recipientEmail:payload.to})){
          if(await ctx.runMutation(internal.rentalEmailDelivery.deferReviewIfNotDueForDelivery,a))return;
          // A first attempt has not crossed the provider boundary. Later
          // attempts retain ambiguity if an earlier worker may have sent.
          const obsolete = row.attempts === 1;
          const threadFinished = !centralThread.tracked || await ctx.runMutation(internal.emailInbox.finishRentalEmailThread,{
            ...a,result:obsolete?"suppressed":"uncertain",
          });
          await ctx.runMutation(internal.rentalEmailDelivery.finish,{...a,result:obsolete&&threadFinished?"skipped":"uncertain"});return;
        }
        if(row.privateVerificationPayloadVersion===1){
          const key=Buffer.from(process.env.GMAIL_DELIVERY_FINGERPRINT_KEY??"","base64");if(key.length!==32)throw Error("Private Gmail fingerprint key is unavailable");
          const gmailKey=createHmac("sha256",key).update("event").update("\0").update(row.key).digest("hex");
          if(!await ctx.runMutation(internal.rentalEmailDelivery.pinPrivateVerificationGmailKey,{...a,secretHash:secretHash!,recipientEmail:payload.to,gmailKey})){
            await ctx.runMutation(internal.rentalEmailDelivery.finish,{...a,result:"uncertain"});return;
          }
        }
        const sendGate = confirmation
          ? await ctx.runMutation(internal.rentalEmailDelivery.beginConfirmationSend,a)
          : await ctx.runQuery(internal.rentalEmailDelivery.ready,a) ? "started" : "stale";
        if(sendGate==="busy")return;
        if(sendGate==="stale"){
          if(!confirmation&&await ctx.runMutation(internal.rentalEmailDelivery.deferReviewIfNotDueForDelivery,a))return;
          if(centralThread.tracked)await ctx.runMutation(internal.emailInbox.finishRentalEmailThread,{deliveryId:a.deliveryId,generation:a.generation,result:"suppressed"});
          await ctx.runMutation(internal.rentalEmailDelivery.finish,{...a,result:"skipped"});return;
        }
        if(row.transport==="gmail"){
          const attachments=payload.attachments??[];
          if(typeof payload.replyTo!=="string"||attachments.reduce((size,attachment)=>size+(attachment.content?.length??0),0)>20_000_000||attachments.some(attachment=>!!attachment.path||!attachment.filename||/[\r\n]/.test(attachment.filename)||typeof attachment.content!=="string"||!attachment.content||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(attachment.content)))throw Error("Gmail attachment or reply address cannot be prepared safely.");
          sendStarted=true;
          const mail={deliveryKey:row.key,to:payload.to,subject:payload.subject,html:payload.html,text:row.plainTextVersion===1&&payload.text?payload.text:auditMessageText(payload),replyTo:payload.replyTo,...(payload.cc?.length?{cc:payload.cc}:{}),...(payload.inReplyTo?{inReplyTo:payload.inReplyTo}:{}),...(payload.references?.length?{references:payload.references}:{}),...(attachments.length?{attachments:attachments.map(attachment=>({filename:attachment.filename,content:attachment.content!}))}:{})};
          const sent:any=row.privateVerificationPayloadVersion===1?await sendGmail(ctx,{...mail,privacyClass:"account_security"},{verificationDeliveryId:String(a.deliveryId),verificationGeneration:a.generation,verificationSecretHash:secretHash!}):await ctx.runAction((internal as any).gmailTransport.send,{mail});
          if(sent.status==="accepted"&&sent.providerMessageId){
            result="sent";gmailMessageId=sent.providerMessageId;gmailThreadId=sent.providerThreadId;gmailRfcMessageId=sent.messageId;
            if(verificationNotice){noticeSubject=payload.subject;noticeMessageId=sent.messageId;noticeTransport="gmail";}
          }else if(sent.status==="failed_before_dispatch"){
            const privateVerificationRequired=verificationNotice&&process.env.PRIVATE_VERIFICATION_EMAIL_ENABLED==="true";
            if(row.privateVerificationPayloadVersion===1||privateVerificationRequired)result="retry";
            else{
              const fallbackState=await ctx.runMutation(internal.rentalEmailDelivery.fallbackGmailToResendAfterRejection,a);
              if(fallbackState==="stale")result="skipped";
              else if(fallbackState!=="switched")result="uncertain";
              else{
                const fallback=await sendBusinessMailTracked(payload);
                providerMessageId=fallback.resendEmailId;
                result=fallback.sent?"sent":fallback.ambiguous?"uncertain":"retry";
                if(result==="sent"&&verificationNotice){noticeSubject=payload.subject;noticeTransport="resend";}
              }
            }
          }else result="uncertain";
        }else{
          sendStarted=true;
          const sent=await sendBusinessMailTracked(payload);
          providerMessageId=sent.resendEmailId;
          result=sent.sent?"sent":sent.ambiguous?"uncertain":"retry";
          if(result==="sent"&&verificationNotice){noticeSubject=payload.subject;noticeMessageId=sent.messageId;noticeTransport="resend";}
        }
        if(centralThread.tracked && !await ctx.runMutation(internal.emailInbox.finishRentalEmailThread,{
          deliveryId:a.deliveryId,generation:a.generation,result:result==="sent"?"sent":result==="uncertain"?"uncertain":result==="skipped"?"suppressed":"failed",...(providerMessageId?{resendEmailId:providerMessageId}:{}),...(gmailMessageId?{gmailMessageId}:{}),...(gmailThreadId?{gmailThreadId}:{}),...(gmailRfcMessageId?{gmailRfcMessageId}:{}),
        }))result="uncertain";
      }
    }
  }catch(error){
    result=sendStarted?"uncertain":"retry";
    missingReceiptPdf=!sendStarted && error instanceof ConvexError && error.data?.code==="RENTAL_CONFIRMATION_PDF_UNAVAILABLE";
  }
  await ctx.runMutation(internal.rentalEmailDelivery.finish,{...a,result,...(missingReceiptPdf?{missingReceiptPdf}:{}),...(result==="sent"&&providerMessageId?{providerMessageId}:{}),...(result==="sent"&&gmailMessageId?{gmailMessageId}:{}),...(result==="sent"&&gmailThreadId?{gmailThreadId}:{}),...(result==="sent"&&gmailRfcMessageId?{gmailRfcMessageId}:{}),...(result==="sent"&&noticeSubject?{noticeSubject}:{}),...(result==="sent"&&noticeMessageId?{noticeMessageId}:{}),...(result==="sent"&&noticeTransport?{noticeTransport}:{})});
}});

export const checkProvider=internalAction({args:{deliveryId:v.id("rental_email_deliveries"),generation:v.number()},handler:async(ctx,a):Promise<void>=>{
 const row=await ctx.runQuery(internal.rentalEmailDelivery.providerCheckContext,a);
 if(!row)return;
 let status="unknown";
 let messageId:string|undefined;
 try{
  if(row.providerMessageId.startsWith("gmail:")){
   const checked=await ctx.runAction(internal.gmailTransport.status,{messageId:row.providerMessageId.slice("gmail:".length)});
   status=checked.status;
  }else{
   const key=process.env.RESEND_API_KEY;
   if(key && /^[a-zA-Z0-9_-]{1,128}$/.test(row.providerMessageId)){
    const response=await fetch(`https://api.resend.com/emails/${encodeURIComponent(row.providerMessageId)}`,{headers:{authorization:`Bearer ${key}`},signal:AbortSignal.timeout(20_000)});
    if(response.ok){const body=await response.json() as {last_event?:unknown;message_id?:unknown};if(typeof body.last_event==="string")status=body.last_event;if(typeof body.message_id==="string"&&body.message_id.length<=512&&!/[\r\n]/.test(body.message_id))messageId=body.message_id;}
   }
  }
 }catch{/* Retry the provider lookup; a network failure is not a bounce. */}
 await ctx.runMutation(internal.rentalEmailDelivery.recordProviderStatus,{...a,status,...(messageId?{messageId}:{})});
}});
