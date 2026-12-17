"use node";
import { createHash, createHmac, randomBytes, randomInt, pbkdf2Sync } from "node:crypto";
import { action } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { v } from "convex/values";
import { sendBusinessMailTracked } from "./lib/mailer";
import { legalVersionForPolicy, CURRENT_PRIVACY_NOTICE_VERSION } from "../shared/legalVersioning";
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
export const request = action({args:{email:v.string(),name:v.optional(v.string()),phone:v.optional(v.string()),purpose:v.union(v.literal("setup"),v.literal("reset")),cartKey:v.optional(v.string()),next:v.optional(v.union(v.literal("verification"),v.literal("chat"),v.literal("review"),v.literal("invoices"))),bookingId:v.optional(v.string())},handler:async(ctx,a):Promise<{challenge:string;returnBookingId:string|null}>=>{
 if(a.purpose==="setup"&&(!a.name?.trim()||!a.phone?.trim()))throw Error("Enter your name and phone number.");
 const challenge=randomBytes(32).toString("base64url"),code=String(randomInt(100000,1000000));
 const {next,bookingId,cartKey,...claimInput}=a;
 const returnBookingId=bookingId?await ctx.runQuery(internal.accountCodeClaims.normalizeReturnBooking,{bookingId}):null;
 const fingerprintKey=Buffer.from(process.env.GMAIL_DELIVERY_FINGERPRINT_KEY??"","base64");
 const deliveryKey=`account-code:${hash(challenge)}`;
 const gmailAttemptKey=fingerprintKey.length===32?createHmac("sha256",fingerprintKey).update("event").update("\0").update(deliveryKey).digest("hex"):undefined;
 const claim=await ctx.runMutation(internal.accountCodeClaims.prepare,{...claimInput,...(a.purpose==="setup"&&cartKey?{cartKey}:{}),challengeHash:hash(challenge),codeHash:hash(challenge+":"+code),...(gmailAttemptKey?{gmailAttemptKey}:{})});
 if(claim){const app=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;

  const url=new URL('/account/setup',app);url.searchParams.set('challenge',challenge);url.searchParams.set('purpose',a.purpose);if(next&&(next==='chat'||next==='invoices'||returnBookingId)){url.searchParams.set('next',next);if(returnBookingId&&next!=='invoices')url.searchParams.set('rental',returnBookingId);}
  const mail={to:claim.email,subject:a.purpose==="reset"?"Reset your DB Cinema Rentals password":"Set up your DB Cinema Rentals account",html:`<h2>${a.purpose==="reset"?"Reset your password":"Set up your account"}</h2><p>Your one-time code is <strong>${code}</strong>.</p><p><a href="${url}">Enter your code and choose a new password</a></p><p>The code works once and expires in one hour. If you requested another code, use the newest email; older codes stop working. Never share this code with Gaffer or anyone else. If you did not request this, ignore this email. Your password will only change after you enter the code and choose a new one.</p>`,deliveryKey};
  let outcome:"sent"|"failed"|"uncertain"="uncertain";
  try {
   if(claim.deliveryTransport==="gmail"){
    const receipt=await ctx.runAction((internal as any).gmailTransport.send,{mail:{...mail,deliveryKey,privacyClass:"account_security"}});
    outcome=receipt.status==="accepted"?"sent":receipt.status==="failed_before_dispatch"?"failed":"uncertain";
    if(receipt.status==="failed_before_dispatch"&&await ctx.runMutation(internal.accountCodeClaims.fallbackGmailDeliveryToResend,{challengeHash:hash(challenge)})){
     const fallback=await sendBusinessMailTracked(mail);
     outcome=fallback.sent?"sent":fallback.ambiguous?"uncertain":"failed";
    }
    }else{
     const receipt=await sendBusinessMailTracked(mail);
     outcome=receipt.sent?"sent":receipt.ambiguous?"uncertain":"failed";
    }
  } catch {
    // A provider exception leaves dispatch uncertain. Preserve the delivery fence.
    outcome="uncertain";
  }
  try {
    await ctx.runMutation(internal.accountCodeClaims.finishDelivery,{challengeHash:hash(challenge),result:outcome});
  } catch {
    console.error("Account code delivery status could not be recorded");
    outcome="uncertain";
  }
  if(a.purpose==="setup"&&outcome!=="sent")throw Error("We could not confirm that your code was sent. Check your inbox, and contact the team if it does not arrive.");
 }
 return {challenge,returnBookingId}; // Same response for unknown reset emails and send throttling.
}});
export const verify = action({args:{challenge:v.string(),code:v.string()},handler:async(ctx,a):Promise<{setupToken:string}>=>{
 if(!/^[A-Za-z0-9_-]{43}$/.test(a.challenge)||!/^\d{6}$/.test(a.code))throw Error("Enter the six-digit code from your email.");
 const setupToken=randomBytes(32).toString("base64url");
 const result=await ctx.runMutation(internal.accountCodeClaims.verify,{challengeHash:hash(a.challenge),codeHash:hash(a.challenge+":"+a.code),setupHash:hash(setupToken)});
 if(!result.ok)throw Error("Invalid or expired code. Request a new code if needed.");return {setupToken};
}});
export const complete = action({args:{setupToken:v.string(),password:v.string(),termsAndPrivacyAcknowledged:v.optional(v.boolean()),termsVersion:v.optional(v.string()),privacyNoticeVersion:v.optional(v.string()),acceptPendingAvatar:v.optional(v.boolean()),previousSessionToken:v.optional(v.string())},handler:async(ctx,a):Promise<{token:string;cartKey?:string}>=>{
 if(!/^[A-Za-z0-9_-]{43}$/.test(a.setupToken))throw Error("Request a new code.");
 if(a.password.length<8||a.password.length>256)throw Error("Choose a password of 8 to 256 characters.");
 // The internal claim row decides whether this is signup or password reset.
 // Validate any submitted acceptance against live server policy before it can
 // reach the mutation; finish() requires it for setup but leaves reset alone.
 if(a.termsAndPrivacyAcknowledged||a.termsVersion||a.privacyNoticeVersion){
  if(!a.termsAndPrivacyAcknowledged||!a.termsVersion||!a.privacyNoticeVersion)throw Error("Please accept the current Terms and Conditions and Privacy Notice.");
  const policy=await ctx.runQuery(api.settings.get,{});
  if(a.termsVersion!==legalVersionForPolicy(policy)||a.privacyNoticeVersion!==CURRENT_PRIVACY_NOTICE_VERSION)throw Error("The Terms or Privacy Notice changed. Review the current versions and try again.");
 }
 const salt=randomBytes(16).toString("hex"),passwordHash=pbkdf2Sync(a.password,Buffer.from(salt,"hex"),100000,32,"sha256").toString("hex");
 const previousSessionToken = /^(?:[a-f0-9]{48}|[a-f0-9]{64})$/.test(a.previousSessionToken ?? "")
   ? a.previousSessionToken : undefined;
 return ctx.runMutation(internal.accountCodeClaims.finish,{setupHash:hash(a.setupToken),salt,hash:passwordHash,sessionToken:randomBytes(32).toString("hex"),termsAndPrivacyAcknowledged:a.termsAndPrivacyAcknowledged,termsVersion:a.termsVersion,privacyNoticeVersion:a.privacyNoticeVersion,acceptPendingAvatar:a.acceptPendingAvatar,previousSessionToken});
}});
