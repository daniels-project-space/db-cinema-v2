"use node";
import {rentalEmail} from "../shared/rentalEmail";
import { createHash,createHmac,randomBytes } from "node:crypto";
import { internalAction,action } from "./_generated/server";
import { internal } from "./_generated/api";
import { v,ConvexError } from "convex/values";
import { businessResendConfigured, sendMail, sendBusinessMailTracked, sendMailWithOutcome, type MailSendOutcome } from "./lib/mailer";
import { sendGmail } from "./gmailTransport";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";
const hash=(secret:string)=>createHash("sha256").update(secret).digest("hex");
const outboxSecret=(nonce:string)=>{
 const encoded=process.env.ACCOUNT_ACCESS_OUTBOX_KEY_V1??"",key=Buffer.from(encoded,"base64");
 if(key.length!==32||key.toString("base64")!==encoded||!/^[a-f0-9]{64}$/.test(nonce))return null;
 return createHmac("sha256",key).update("db-cinema-signin-v1\0").update(nonce).digest("base64url");
};
const accessQuery=(next?:"chat"|"review"|"verification"|"invoices",bookingId?:string)=>{
 const query=new URLSearchParams();if(next==="chat"||next==="invoices")query.set("next",next);if((next==="review"||next==="verification")&&bookingId)query.set("next",next);if((next==="chat"||next==="review"||next==="verification")&&bookingId)query.set("rental",bookingId);const value=query.toString();return value?`?${value}`:"";
};
export const sendForSignup=internalAction({args:{email:v.string(),credentialHash:v.string(),next:v.optional(v.union(v.literal("chat"),v.literal("review"),v.literal("verification"),v.literal("invoices"))),bookingId:v.optional(v.id("bookings"))},handler:async(ctx,a):Promise<void>=>{
 const secret=randomBytes(32).toString("base64url"),claim:any=await ctx.runMutation(internal.accountClaims.prepareSignup,{email:a.email,credentialHash:a.credentialHash,secretHash:hash(secret)});if(!claim)return;
 const app=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
 if(!await sendMail(ctx, {to:claim.email,subject:"Confirm your DB Cinema Rentals account",html:`<h2>Confirm your account</h2><p>You requested a new DB Cinema Rentals account. Confirm your email to activate the password you chose and open your rental workspace.</p><p><a href="${app}/account/access${accessQuery(a.next,a.bookingId)}#${secret}">Confirm account creation</a></p><p>This link expires in one hour and works once. If you didn’t create this account, don’t click this link. You can ignore this email.</p>`}))throw Error("Signup confirmation email could not be delivered. Request a sign-in link to recover access.");
}});
export const sendForRental=internalAction({args:{bookingId:v.id("bookings")},handler:async(ctx,a):Promise<void>=>{
 const secret=randomBytes(32).toString("base64url"),claim:any=await ctx.runMutation(internal.accountClaims.prepare,{...a,secretHash:hash(secret)});if(!claim)return;
 const app=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
 const exactClaim = {bookingId:a.bookingId,claimId:claim.claimId};
 if (!await ctx.runMutation(internal.accountClaims.beginRentalAccessDispatch,{...exactClaim,email:claim.email})) return;
 let result: MailSendOutcome;
 try {
  result = await sendMailWithOutcome(ctx, {deliveryKey:`rental-account-access:${claim.claimId}`,privacyClass:"account_security",to:claim.email,subject:"Your DB Cinema rental access is ready",html:rentalEmail({title:"Your private rental workspace",preview:"Sign in securely to access your rental and account.",url:`${app}/account/access?next=verification#${encodeURIComponent(secret)}`,button:"Open my rental account",body:"<p>Use this private link to sign in, complete your rental checks and follow verification.</p><p>This one-time link expires in one hour. After signing in, you can set a password in Account → Security if you have not already. Don’t forward the link. Equipment handover requires completed checks and approval.</p>"})});
 } catch {
  await ctx.runMutation(internal.accountClaims.uncertainRentalAccess,exactClaim);
  return;
 }
 if (!result.sent && result.failure.ambiguous) {
  await ctx.runMutation(internal.accountClaims.uncertainRentalAccess,exactClaim);
  return;
 }
 if(!result.sent){await ctx.runMutation(internal.accountClaims.failed,exactClaim);throw Error("Rental account access email could not be delivered; it is queued for retry.");}
 await ctx.runMutation(internal.accountClaims.sent,{bookingId:a.bookingId,claimId:claim.claimId});
}});
export const retryRentalAccess=internalAction({args:{},handler:async(ctx):Promise<void>=>{
    if (!backgroundJobsEnabled()) return;
 const due=await ctx.runQuery(internal.accountClaims.dueRentalAccess,{});
 for(const bookingId of due)await ctx.scheduler.runAfter(0,internal.accountAccess.sendForRental,{bookingId});
}});
export const requestSignIn=action({args:{email:v.string(),next:v.optional(v.union(v.literal("chat"),v.literal("review"),v.literal("verification"),v.literal("invoices"))),bookingId:v.optional(v.id("bookings"))},handler:async(ctx,{email,next,bookingId}):Promise<{ok:true;delivery:"queued"|"unavailable"}>=>{
 // The encrypted sign-in outbox is Gmail-only. If the verified info@ alias
 // is not fully ready, use the existing Resend worker instead of queueing a
 // Gmail-only link that cannot be delivered.
 const gmailReady=process.env.ACCOUNT_ACCESS_SIGNIN_OUTBOX_ENABLED==="true"&&
  await ctx.runQuery(internal.gmailConnection.canSendTransactional,{}).catch(()=>false)===true;
 if(gmailReady){
  const nonce=randomBytes(32).toString("hex"),secret=outboxSecret(nonce);
  const fingerprintEncoded=process.env.GMAIL_DELIVERY_FINGERPRINT_KEY??"",fingerprint=Buffer.from(fingerprintEncoded,"base64");
  if (!secret) {
   await reportSignInOutboxConfigurationFailure(ctx,"signing_key_unavailable");
  } else if (fingerprint.length!==32||fingerprint.toString("base64")!==fingerprintEncoded) {
   await reportSignInOutboxConfigurationFailure(ctx,"fingerprint_unavailable");
  } else {
   const origin=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
   await ctx.runMutation(internal.accountClaims.prepareSignIn,{email,secretHash:hash(secret),outbox:{nonce,keyVersion:1,transport:"gmail",origin,...(next?{next}:{}),...(bookingId?{destinationBookingId:bookingId}:{})}});
   return {ok:true,delivery:"queued"};
  }
 }
 // Provider choice is still open because no Gmail claim was created or dispatched.
 if (!businessResendConfigured()) {
  if (!gmailReady) await reportSignInOutboxConfigurationFailure(ctx,"resend_unavailable");
  return {ok:true,delivery:"unavailable"};
 }
 const secret=randomBytes(32).toString("base64url"),claim:any=await ctx.runMutation(internal.accountClaims.prepareSignIn,{email,secretHash:hash(secret)});
 if(claim)await ctx.scheduler.runAfter(0,internal.accountAccess.sendSignIn,{email:claim.email,secret,next,bookingId});
 return {ok:true,delivery:"queued"};
}});
async function reportSignInOutboxConfigurationFailure(ctx:any,reason:"signing_key_unavailable"|"fingerprint_unavailable"|"signing_key_rotated"|"fingerprint_rotated"|"resend_unavailable"){
 try{await ctx.runMutation(internal.accountClaims.reportSignInOutboxConfigurationFailure,{reason});}
 catch{console.error("Account sign-in outbox configuration failure could not be queued for admin review");}
}
export const sendSignInOutbox=internalAction({args:{linkId:v.id("account_access_links")},handler:async(ctx,{linkId}):Promise<void>=>{
 const claim=await ctx.runQuery(internal.accountClaims.signInOutbox,{linkId});if(!claim)return;
 const secret=outboxSecret(claim.nonce);if(!secret){await reportSignInOutboxConfigurationFailure(ctx,"signing_key_unavailable");return;}
 if(hash(secret)!==claim.secretHash){await reportSignInOutboxConfigurationFailure(ctx,"signing_key_rotated");return;}
 const fingerprintEncoded=process.env.GMAIL_DELIVERY_FINGERPRINT_KEY??"",fingerprint=Buffer.from(fingerprintEncoded,"base64");
 if(fingerprint.length!==32||fingerprint.toString("base64")!==fingerprintEncoded){await reportSignInOutboxConfigurationFailure(ctx,"fingerprint_unavailable");return;}
 const gmailAttemptKey=createHmac("sha256",fingerprint).update("event").update("\0").update(`account-signin:${linkId}`).digest("hex");
 if(claim.gmailAttemptKey&&claim.gmailAttemptKey!==gmailAttemptKey){await reportSignInOutboxConfigurationFailure(ctx,"fingerprint_rotated");return;}
 if(!await ctx.runMutation(internal.accountClaims.fenceSignInDispatch,{linkId,gmailAttemptKey}))return;
 const html=`<h2>Your rental workspace</h2><p><a href="${claim.origin}/account/access${accessQuery(claim.next,claim.destinationBookingId)}#${encodeURIComponent(secret)}">Sign in securely</a></p><p>This private link works once and expires in one hour. Don’t forward it. If you didn’t request this email, ignore it.</p>`;
 await sendGmail(ctx,{to:claim.email,subject:"Sign in to DB Cinema Rentals",html,deliveryKey:`account-signin:${linkId}`,privacyClass:"account_security"},{signInLinkId:linkId});
}});
export const requestGuestRecovery=action({args:{token:v.string(),bookingId:v.id("bookings")},handler:async(ctx,args):Promise<{sent:boolean;uncertain?:true}>=>{
 const secret=randomBytes(32).toString("base64url"),claim:any=await ctx.runMutation(internal.accountClaims.prepareGuestRecovery,{...args,secretHash:hash(secret)});
 if(claim){
  const app=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
  if(!await ctx.runQuery(internal.accountClaims.guestRecoveryDeliveryEligible,{...args,claimId:claim.claimId,email:claim.email}))return {sent:false};
  let result: MailSendOutcome;
  try {
   result=await sendMailWithOutcome(ctx,{deliveryKey:`guest-rental-access:${args.bookingId}:${hash(secret)}`,privacyClass:"account_security",to:claim.email,subject:"Confirm your DB Cinema rental",html:rentalEmail({title:"Confirm your rental",preview:"Securely restore access to your rental.",url:`${app}/account/access?next=chat&purpose=guest-recovery&rental=${encodeURIComponent(args.bookingId)}#${encodeURIComponent(secret)}`,button:"Confirm rental access",body:"<p>Use this private link to restore access to your rental. It expires in one hour and works once.</p><p>If you did not request this link, you can ignore this email.</p>"})});
  } catch { return {sent:false,uncertain:true}; }
  if(!result.sent){
   if(result.failure.ambiguous)return {sent:false,uncertain:true};
   throw Error("We could not send the confirmation email. Please try again later.");
  }
 }
 return {sent:!!claim};
}});
export const sendSignIn=internalAction({args:{email:v.string(),secret:v.string(),next:v.optional(v.union(v.literal("chat"),v.literal("review"),v.literal("verification"),v.literal("invoices"))),bookingId:v.optional(v.id("bookings")),attempt:v.optional(v.number())},handler:async(ctx,a):Promise<void>=>{
 if(!await ctx.runQuery(internal.accountClaims.signInDeliveryEligible,{email:a.email,secretHash:hash(a.secret)}))return;
 const app=new URL(process.env.APP_URL??"https://dbcinemarentals.com").origin;
 const delivery=await sendBusinessMailTracked({deliveryKey:`account-signin:${hash(a.secret)}`,to:a.email,subject:"Sign in to DB Cinema Rentals",html:`<h2>Your rental workspace</h2><p><a href="${app}/account/access${accessQuery(a.next,a.bookingId)}#${encodeURIComponent(a.secret)}">Sign in securely</a></p><p>This private link works once and expires in one hour. Don’t forward it. If you didn’t request this email, ignore it.</p>`});
 const ok=delivery.sent;
 if(!ok){
  const attempt=a.attempt??0;
  if(attempt<2){await ctx.scheduler.runAfter((attempt+1)*60000,internal.accountAccess.sendSignIn,{...a,attempt:attempt+1});return;}
  throw Error("Account sign-in email could not be delivered.");
 }
}});
export const exchange=action({args:{secret:v.string()},handler:async(ctx,{secret}):Promise<{token:string;bookingId?:string}>=>{
 if(!/^[A-Za-z0-9_-]{43}$/.test(secret))throw new ConvexError({code:"ACCESS_LINK_INVALID",message:"Invalid sign-in link."});return ctx.runMutation(internal.accountClaims.exchange,{secretHash:hash(secret),sessionToken:randomBytes(32).toString("hex")});
}});
