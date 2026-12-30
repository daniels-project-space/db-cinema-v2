import { ensureReferralCode } from "./lib/referrals";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { v,ConvexError } from "convex/values";
import { bump } from "./rateLimit";
import { linkVerificationCopies } from "./lib/verificationOwnership";
import { enqueueVerifiedGuestClaims } from "./lib/guestRentalClaimQueue";
import { attestedCheckoutRecipient, belongsToRentalAccount, currentUncertainRentalAccessClaim, hasUniqueVerifiedRentalEmail, hasVerifiedRentalEmail, paidCheckoutRecipient, paidVerificationRecipient, rentalAccountMayReceiveHandoverEmail } from "./lib/rentalAccount";
import { accountForToken } from "./lib/rentalChat";
import { recordGuestDiditFence } from "./lib/diditGuestClaimFence";
import { hasBookingDiditApproval, hasValidPaidCheckoutTimestamp, hasValidPaidConfirmationTimestamp, renterRentalActionReady } from "../shared/renterRentalActionGate";
import { isPhoneLike } from "../shared/checkoutPhone";
import { queueOwnerNotification } from "./lib/adminPush";
import { assertNormalizedAccountEmailAvailable, findAccountByNormalizedEmail } from "./lib/normalizedAccountEmail";
import { queueRentalEmail } from "./lib/rentalEmailQueue";
import { guestVerificationReuseEnabled } from "./lib/diditRollout";
import { paidVerificationNoticeOpen } from "../shared/verificationProgress";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

async function queueConfirmedDiditEmailAfterEmailProof(ctx:any,booking:any,account:any) {
 if(!booking||!account||booking.accountAccessRequired!==true||booking.accountId!==account._id||
   !booking.accountAccessEmailVerifiedAt||!hasVerifiedRentalEmail(account)||
   !rentalAccountMayReceiveHandoverEmail(booking,account)||!hasValidPaidCheckoutTimestamp(booking)||
   !hasValidPaidConfirmationTimestamp(booking)||!renterRentalActionReady(booking)||
   !hasBookingDiditApproval(booking)||booking.cancellationDecision||booking.returnDecision||booking.returnedAt)return false;
 const previous=(await ctx.db.query("rental_email_deliveries")
   .withIndex("by_booking_kind",(q:any)=>q.eq("bookingId",booking._id).eq("kind","verification"))
   .order("desc").take(100))[0];
 const awaitingRecipientProof = previous?.state === "pending" && previous.attempts === 0 && !previous.payloadStorageId &&
   previous.confirmationRecipient?.accountId === account._id && previous.confirmationRecipient.email === "";
 if(previous?.verificationStatus==="verified"&&["pending","sending","sent","uncertain"].includes(previous.state)&&!awaitingRecipientProof)return false;
 await queueRentalEmail(ctx,booking._id,"verification",{verificationStatus:"verified"});
 return true;
}
/** Account bootstrap is allowed only when a paid booking has a complete,
 * self-consistent signed Terms + Privacy snapshot. This records the renter's
 * actual checkout acceptance; it never upgrades a historic agreement. */
function acceptedAccountTerms(booking: any) {
 const acceptedAt=booking.agreementSignedAt,docs=booking.agreementDocs;
 if(!Number.isSafeInteger(acceptedAt)||acceptedAt<=0||!Array.isArray(docs)||!booking.agreementName?.trim())return null;
 let snapshot:any;
 try{snapshot=JSON.parse(booking.agreementSnapshot??"")}catch{return null}
 if(snapshot?.format!==1||snapshot.acceptedAt!==acceptedAt||snapshot.signer!==booking.agreementName.trim()||
   snapshot.particulars?.timeZone!=="Europe/London"||!Array.isArray(snapshot.particulars?.lineItems)||!Array.isArray(snapshot.documents))return null;
 const unique=(kind:string)=>{const matches=docs.filter((doc:any)=>doc?.kind===kind);return matches.length===1&&typeof matches[0].version==="string"&&matches[0].version.length>0?matches[0]:null};
 const terms=unique("terms"),rental=unique("rental-agreement"),privacy=unique("privacy");
 if(!terms||!rental||!privacy||terms.version!==rental.version||snapshot.version!==rental.version)return null;
 if(snapshot.documents.length!==docs.length||docs.some((doc:any)=>snapshot.documents.filter((saved:any)=>saved?.kind===doc?.kind&&saved?.version===doc?.version).length!==1))return null;
 return {accountTermsVersion:terms.version,accountTermsAcceptedAt:acceptedAt,privacyNoticeVersion:privacy.version,privacyNoticeAcknowledgedAt:acceptedAt};
}
async function previouslyVerifiedLegacyGuest(ctx: any, booking: any) {
 if(!booking?.accountId||booking.accountAccessRequired!==true||!["confirmed","active","returned"].includes(booking.status)||
   !Number.isSafeInteger(booking.accountAccessEmailVerifiedAt)||booking.accountAccessEmailVerifiedAt<=0||booking.accountAccessEmailVerifiedAt>Date.now()||
   booking.checkoutPaymentStatus!=null||booking.checkoutPaymentAmountPence!=null||booking.checkoutExpectedAmountPence!=null||booking.paidCheckoutRecipientEmail!=null)return false;
 const account=await ctx.db.get(booking.accountId);
 return !!account&&account.blockedAt==null&&hasVerifiedRentalEmail(account)&&booking.guestEmail?.trim().toLowerCase()===account.email.trim().toLowerCase();
}
async function wakeCheckoutPhotoRecovery(ctx:any, bookingId:any, account:any) {
 const booking=await ctx.db.get(bookingId);
 if(!booking?.checkoutPhotoAutoAdopt||!hasVerifiedRentalEmail(account)||account.blockedAt!=null||!belongsToRentalAccount(booking,account))return;
 const photo=await ctx.db.query("checkout_profile_photos").withIndex("by_booking",(q:any)=>q.eq("bookingId",bookingId)).unique();
 if(photo){const retryAt=Date.now()+24*60*60_000;if(photo.cleanupDueAt==null||photo.cleanupDueAt>retryAt)await ctx.db.patch(photo._id,{cleanupDueAt:retryAt});}
}
function checkoutPhotoRevisionPatch(booking:any, account:any) {
 if(booking.checkoutPhotoAutoAdopt!==true||booking.checkoutPhotoExpectedAvatarRevision!==undefined)return {};
 const revision=account.avatarUploadRevision??0;
 return Number.isSafeInteger(revision)&&revision>=0?{checkoutPhotoExpectedAvatarRevision:revision}:{};
}
function missingCheckoutContactPatch(account:any,booking:any,customer:any=null) {
 const patch:any={};
 const phone=[booking?.guestPhone,customer?.phone].find(value=>typeof value==="string"&&isPhoneLike(value));
 if(!String(account?.phone??"").trim()&&typeof phone==="string")patch.phone=phone.trim();
 const address=[booking?.billingAddress,customer?.savedAddress].find(value=>typeof value==="string"&&value.trim().length>=10&&value.trim().length<=1000);
 const normalizedAddress=typeof address==="string"?address.trim():"";
 if(!String(account?.address??"").trim()&&normalizedAddress)patch.address=normalizedAddress;
 return patch;
}
async function checkoutCustomerForAccount(ctx:any,booking:any,email:string) {
 const normalizedEmail=email.trim().toLowerCase();
 const linked=booking.customerId?await ctx.db.get(booking.customerId):null;
 if(typeof linked?.email==="string"&&linked.email.trim().toLowerCase()===normalizedEmail)return linked;
 return await ctx.db.query("customers").withIndex("by_email",(q:any)=>q.eq("email",normalizedEmail)).first();
}
function confirmedPaidCheckoutContact(booking:any,now=Date.now()) {
 return !!booking&&["confirmed","active","returned"].includes(booking.status)&&
  Number.isSafeInteger(booking.paidConfirmedAt)&&booking.paidConfirmedAt>0&&booking.paidConfirmedAt<=now&&
  hasValidPaidCheckoutTimestamp(booking,now)&&booking.checkoutPaymentStatus==="paid"&&
  typeof booking.stripePaymentIntentId==="string"&&!!booking.stripePaymentIntentId&&
  Number.isSafeInteger(booking.checkoutExpectedAmountPence)&&booking.checkoutExpectedAmountPence>0&&
  booking.checkoutPaymentAmountPence===booking.checkoutExpectedAmountPence&&
  (booking.currency??"GBP").toUpperCase()==="GBP"&&
  (booking.checkoutPaymentCurrency??"GBP").toUpperCase()==="GBP";
}
/** Runs inside the attested paid-booking transaction, independently of email delivery. */
export async function ensurePaidBookingAccount(ctx: any, booking: any, allowPendingVerification=false) {
 const paidPending=allowPendingVerification&&booking.status==="pending_verification"&&booking.verificationProvider==="didit"&&hasValidPaidCheckoutTimestamp(booking)&&!booking.cancellationDecision&&!booking.returnDecision;
 if(!["confirmed","active"].includes(booking.status)&&!paidPending)return null;
 if(booking.accountAccessRequired===true&&!attestedCheckoutRecipient(booking)&&!await previouslyVerifiedLegacyGuest(ctx,booking))return null;
 const email=booking.guestEmail?.trim().toLowerCase();if(!email)return null;
 const emailLookup=booking.accountId?null:await findAccountByNormalizedEmail(ctx,email);
 // Do not create a second account while a partial migration could still hide
 // an older mixed-case address. Duplicate normalized owners are ambiguous and
 // remain unlinked until an operator resolves them.
 if(emailLookup&&(!emailLookup.ready||emailLookup.ambiguous))return null;
 let account=booking.accountId?await ctx.db.get(booking.accountId):emailLookup?.account??null;
 if(booking.accountId&&!account)throw Error("The rental account no longer exists.");
 if(booking.accountAccessRequired===true&&account&&account.email?.trim().toLowerCase()!==email)return null;
 if(account?.blockedAt!=null)return null;
 if(account&&!booking.accountId&&booking.accountAccessRequired===true){
  // Keep the paid guest rental unlinked until the renter proves control of
  // this email. When the email already belongs to a verified account, though,
  // retain its own checkout contact details on that account instead of
  // returning before they are copied. Only fill blanks; never overwrite a
  // renter-managed profile field.
  if(hasVerifiedRentalEmail(account)){
   const customer=await checkoutCustomerForAccount(ctx,booking,email);
   const contactPatch=missingCheckoutContactPatch(account,booking,customer);
   if(Object.keys(contactPatch).length)await ctx.db.patch(account._id,contactPatch);
  }
  return account;
 }
 const customer=await checkoutCustomerForAccount(ctx,booking,email);
 const details={name:[booking.guestName,customer?.name,booking.agreementName].find(value=>typeof value==="string"&&value.trim())?.trim(),phone:[booking.guestPhone,customer?.phone].find(value=>typeof value==="string"&&isPhoneLike(value))?.trim(),address:[booking.billingAddress,customer?.savedAddress].find(value=>typeof value==="string"&&value.trim().length>=10&&value.trim().length<=1000)?.trim()};
 if(!account){
  await assertNormalizedAccountEmailAvailable(ctx,email);
  const acceptance=acceptedAccountTerms(booking);
  if(!acceptance)return null;
  const id=await ctx.db.insert("accounts",{email,normalizedEmail:email,...details,...acceptance,emailVerificationRequired:true,firstRentalPaidAt:Date.now(),createdAt:Date.now()});
  await ensureReferralCode(ctx,id);account=await ctx.db.get(id);
  await ctx.db.patch(booking._id,{accountCreatedAtCheckout:true});
 }else{
  // A checkout seed has no login identity yet. Never overwrite an established
  // profile or confer email ownership from a successful card payment.
  const seeded=account.checkoutSeedHash&&!account.hash&&!account.googleId&&!account.emailVerifiedAt&&!account.firstRentalPaidAt;
  const contactBelongsToAccount=booking.guestEmail?.trim().toLowerCase()===account.email?.trim().toLowerCase();
  const profilePatch=contactBelongsToAccount?(seeded?details:missingCheckoutContactPatch(account,booking,customer)):{};
  await ctx.db.patch(account._id,{...(contactBelongsToAccount&&!account.firstRentalPaidAt?{firstRentalPaidAt:Date.now()}:{}),...profilePatch});
  if(seeded&&contactBelongsToAccount)await ctx.db.patch(booking._id,{accountCreatedAtCheckout:true});
  account=await ctx.db.get(account._id);
 }
 const accountLinkChanged=booking.accountId!==account._id;
 await ctx.db.patch(booking._id,{accountId:account._id,...checkoutPhotoRevisionPatch(booking,account)});
 await wakeCheckoutPhotoRecovery(ctx,booking._id,account);
 if(booking.checkoutPhotoAutoAdopt===true)try{await ctx.scheduler.runAfter(0,(internal as any).checkoutPhotoAdoption.autoAdopt,{accountId:account._id,bookingId:booking._id});}catch{}
 if(accountLinkChanged&&hasVerifiedRentalEmail(account))
  await ctx.scheduler.runAfter(0,internal.emailInbox.linkVerifiedHistory,{accountId:account._id,cursor:null});
 if(belongsToRentalAccount({...booking,accountId:account._id},account))
  await linkVerificationCopies(ctx,booking._id,account._id);
 return account;
}
/**
 * One-booking repair for confirmed card-paid rentals whose checkout contact
 * was recorded on the booking but omitted from an already-existing account.
 * It is internal-only and fills blanks from that same booking; it cannot
 * replace renter-entered profile data or link a booking to another account.
 */
export const backfillConfirmedRentalContact = internalMutation({
 args:{bookingId:v.id("bookings")},
 handler:async(ctx,{bookingId})=>{
  const booking=await ctx.db.get(bookingId);
  if(!booking||!confirmedPaidCheckoutContact(booking)||!booking.accountId)return false;
  const account=await ctx.db.get(booking.accountId);
  if(!account||account.blockedAt!=null||!belongsToRentalAccount(booking,account)||
     booking.guestEmail?.trim().toLowerCase()!==account.email?.trim().toLowerCase())return false;
  const patch=missingCheckoutContactPatch(account,booking,await checkoutCustomerForAccount(ctx,booking,account.email));
  if(!Object.keys(patch).length)return false;
  await ctx.db.patch(account._id,patch);
  return true;
 }
});
export const recoverMyConfirmedRentalContact = mutation({
 args:{token:v.string()},
 handler:async(ctx,{token})=>{
  const account=await accountForToken(ctx,token,true);
  if(!account||!hasVerifiedRentalEmail(account))return false;
  if(String(account.phone??"").trim()&&String(account.address??"").trim())return false;
  if(!(await bump(ctx,`account-contact-recovery:${account._id}`,6,3600000)).allowed)return false;
  const email=account.email.trim().toLowerCase();
  const pages=await Promise.all(["confirmed","active","returned"].map(status=>ctx.db.query("bookings").withIndex("by_account_status",q=>q.eq("accountId",account._id).eq("status",status as "confirmed" | "active" | "returned")).order("desc").take(100)));
  // A paid guest checkout may deliberately remain unlinked until the renter
  // proves email ownership. After they verify that same address, recover only
  // the profile contact from its Stripe-attested checkout; never link or
  // expose that rental through this profile-only repair.
  const canRecoverUnlinkedGuest=await hasUniqueVerifiedRentalEmail(ctx,account);
  const guestBookings=canRecoverUnlinkedGuest
    ? await ctx.db.query("bookings").withIndex("by_guestEmail",q=>q.eq("guestEmail",email)).order("desc").take(100)
    : [];
  const bookings=[...new Map([...pages.flat(),...guestBookings].map(booking=>[String(booking._id),booking])).values()].sort((left,right)=>right._creationTime-left._creationTime);
  const candidate={...account};
  for(const booking of bookings){
   const linkedRental=confirmedPaidCheckoutContact(booking)&&belongsToRentalAccount(booking,account);
   const attestedGuest=booking.accountAccessRequired===true&&(booking.accountId===account._id||!booking.accountId&&canRecoverUnlinkedGuest)&&
    ["pending_verification","confirmed","active","returned"].includes(booking.status)&&
    booking.guestEmail?.trim().toLowerCase()===email&&attestedCheckoutRecipient(booking)===email;
   if((!linkedRental&&!attestedGuest)||booking.guestEmail?.trim().toLowerCase()!==email)continue;
   const customer=await checkoutCustomerForAccount(ctx,booking,email);
   Object.assign(candidate,missingCheckoutContactPatch(candidate,booking,customer?.email?.trim().toLowerCase()===email?customer:null));
   if(String(candidate.phone??"").trim()&&String(candidate.address??"").trim())break;
  }
  const patch=missingCheckoutContactPatch(account,{guestPhone:candidate.phone,billingAddress:candidate.address});
  if(!Object.keys(patch).length)return false;
  await ctx.db.patch(account._id,patch);
  return true;
 }
});
export const bootstrapPaid = internalMutation({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
 const booking=await ctx.db.get(bookingId);
 if(!booking)return false;
 const needsBootstrap=booking.status==="pending_verification"&&booking.verificationProvider==="didit"&&booking.accountAccessRequired===true&&hasValidPaidCheckoutTimestamp(booking)&&!booking.cancellationDecision&&!booking.returnDecision;
 const eligible=!!paidCheckoutRecipient(booking)&&(!booking.accountId||!!await paidVerificationRecipient(ctx,booking));
 const account=eligible?await ensurePaidBookingAccount(ctx,booking,true):null;
 await ctx.db.patch(bookingId,{accountBootstrapDueAt:undefined});
 if(needsBootstrap&&!account)await queueOwnerNotification(ctx,{eventKey:`account-bootstrap:${bookingId}`,kind:"checkout_failure",bookingId,title:"Rental account needs attention",body:"The paid rental account could not be prepared. Check the rental before assisting the customer."});
 return !!account;
}});
export const recoverPaidBootstraps = internalMutation({args:{},handler:async ctx=>{
    if (!backgroundJobsEnabled()) return;
 const now=Date.now();
 const bookings=await ctx.db.query("bookings").withIndex("by_account_bootstrap_due",q=>q.gte("accountBootstrapDueAt",0).lte("accountBootstrapDueAt",now)).take(50);
 for(const booking of bookings){
  const attempts=booking.accountBootstrapAttempts??0;
  if(attempts>=5){
   await ctx.db.patch(booking._id,{accountBootstrapDueAt:undefined});
   await queueOwnerNotification(ctx,{eventKey:`account-bootstrap:${booking._id}`,kind:"checkout_failure",bookingId:booking._id,title:"Rental account needs attention",body:"The paid rental account could not be prepared. Check the rental before assisting the customer."});
   continue;
  }
  await ctx.db.patch(booking._id,{accountBootstrapAttempts:attempts+1,accountBootstrapDueAt:now+Math.min(30,2**attempts)*60000});
  await ctx.scheduler.runAfter(0,internal.accountClaims.bootstrapPaid,{bookingId:booking._id});
 }
}});
export const prepareSignup=internalMutation({args:{email:v.string(),credentialHash:v.string(),secretHash:v.string()},handler:async(ctx,a)=>{
 const emailLookup=await findAccountByNormalizedEmail(ctx,a.email);
 const account=emailLookup.ambiguous?null:emailLookup.account;
 if(!account||account.blockedAt!=null||!account.emailVerificationRequired||account.emailVerifiedAt||account.hash!==a.credentialHash)return null;
 if(!(await bump(ctx,`account-signup:${a.email}`,3,3600000)).allowed||!(await bump(ctx,"account-signup:global",120,3600000)).allowed)return null;
 await ctx.db.insert("account_access_links",{accountId:account._id,recipientEmail:account.email.trim().toLowerCase(),purpose:"signup",credentialHash:a.credentialHash,secretHash:a.secretHash,createdAt:Date.now(),expiresAt:Date.now()+3600000});return {email:account.email};
}});
export const prepareSignIn=internalMutation({args:{email:v.string(),secretHash:v.string(),outbox:v.optional(v.object({nonce:v.string(),keyVersion:v.literal(1),transport:v.literal("gmail"),origin:v.string(),next:v.optional(v.union(v.literal("chat"),v.literal("review"),v.literal("verification"),v.literal("invoices"))),destinationBookingId:v.optional(v.id("bookings"))}))},handler:async(ctx,a)=>{
 const email=a.email.trim().toLowerCase();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return null;
 const perEmail=await bump(ctx,`account-signin:${email}`,3,3600000);
 if(!perEmail.allowed)return null;
 const global=await bump(ctx,"account-signin:global",120,3600000);if(!global.allowed)return null;
 const emailLookup=await findAccountByNormalizedEmail(ctx,email);
 const account=emailLookup.ambiguous?null:emailLookup.account;if(!account||account.blockedAt!=null)return null;
 const links=await ctx.db.query("account_access_links").withIndex("by_account",q=>q.eq("accountId",account._id)).collect();
 for(const link of links)if(!link.bookingId&&!link.usedAt&&link.expiresAt>Date.now())await ctx.db.patch(link._id,{expiresAt:Date.now()});
 const now=Date.now();
 const linkId=await ctx.db.insert("account_access_links",{accountId:account._id,recipientEmail:email,secretHash:a.secretHash,createdAt:now,expiresAt:now+3600000,...(a.outbox?{signInOutbox:{...a.outbox,recipientEmail:email}}:{})});
 if(a.outbox)for(const delay of [0,6*60000,12*60000])await ctx.scheduler.runAfter(delay,internal.accountAccess.sendSignInOutbox,{linkId});
 return {email};
}});
export const signInDeliveryEligible=internalQuery({args:{email:v.string(),secretHash:v.string()},handler:async(ctx,{email,secretHash})=>{
 const link=await ctx.db.query("account_access_links").withIndex("by_hash",q=>q.eq("secretHash",secretHash)).unique();
 if(!link||link.bookingId||link.purpose||link.usedAt||link.expiresAt<=Date.now())return false;
 const account=await ctx.db.get(link.accountId);
 const recipientEmail=link.recipientEmail??link.signInOutbox?.recipientEmail;
 return !!account&&!!recipientEmail&&account.blockedAt==null&&account.email.trim().toLowerCase()===recipientEmail&&recipientEmail===email.trim().toLowerCase();
}});
export const signInOutbox=internalQuery({args:{linkId:v.id("account_access_links")},handler:async(ctx,{linkId})=>{
 const link=await ctx.db.get(linkId);if(!link?.signInOutbox||link.bookingId||link.purpose||link.usedAt||link.expiresAt<=Date.now())return null;
 const account=await ctx.db.get(link.accountId);if(!account||account.blockedAt!=null||account.email.trim().toLowerCase()!==link.signInOutbox.recipientEmail)return null;
 return {email:account.email,secretHash:link.secretHash,gmailAttemptKey:link.gmailAttemptKey,...link.signInOutbox};
}});
export const reportSignInOutboxConfigurationFailure=internalMutation({args:{reason:v.union(v.literal("signing_key_unavailable"),v.literal("fingerprint_unavailable"),v.literal("signing_key_rotated"),v.literal("fingerprint_rotated"),v.literal("resend_unavailable"))},handler:async(ctx,{reason})=>{
 const day=Math.floor(Date.now()/86400000);
 const details={
  signing_key_unavailable:"The account sign-in outbox key is missing or invalid. Check ACCOUNT_ACCESS_OUTBOX_KEY_V1 in the deployed Convex environment.",
  fingerprint_unavailable:"The Gmail delivery fingerprint key is missing or invalid. Check GMAIL_DELIVERY_FINGERPRINT_KEY in the deployed Convex environment.",
  signing_key_rotated:"A queued sign-in link no longer matches the configured outbox key. Reconcile delivery before issuing a replacement.",
  fingerprint_rotated:"A queued Gmail sign-in attempt no longer matches the configured fingerprint key. Reconcile its dispatch before issuing a replacement.",
  resend_unavailable:"Gmail sign-in delivery is unavailable and the Resend fallback is missing a valid business sender or API key. Restore the Gmail connection or configure RESEND_FROM and RESEND_API_KEY in Convex."
 } as const;
 return queueOwnerNotification(ctx,{eventKey:`account-signin-outbox-config:${reason}:${day}`,kind:"checkout_failure",title:"Sign-in email needs attention",body:`${details[reason]} Existing sign-in links and delivery fences were left unchanged.`});
}});
export const fenceSignInDispatch=internalMutation({args:{linkId:v.id("account_access_links"),gmailAttemptKey:v.string()},handler:async(ctx,{linkId,gmailAttemptKey})=>{
 const link=await ctx.db.get(linkId);if(!/^[a-f0-9]{64}$/.test(gmailAttemptKey)||!link?.signInOutbox||link.bookingId||link.purpose||link.usedAt||link.expiresAt<=Date.now()||(link.gmailAttemptKey&&link.gmailAttemptKey!==gmailAttemptKey))return false;
 const account=await ctx.db.get(link.accountId);if(!account||account.blockedAt!=null||account.email.trim().toLowerCase()!==link.signInOutbox.recipientEmail)return false;
 if(!link.gmailAttemptKey)await ctx.db.patch(linkId,{gmailAttemptKey});return true;
}});
function guestRecoveryEligible(account: Doc<"accounts">, booking: Doc<"bookings"> | null) {
 const email=account.email.trim().toLowerCase();
 return hasVerifiedRentalEmail(account)&&!!booking&&
  (booking.accountId===account._id||(!booking.accountId&&["pending_verification","confirmed","active"].includes(booking.status)&&!booking.noHandoverClosureFence))&&
  booking.accountAccessRequired===true&&
  !booking.accountAccessEmailVerifiedAt&&booking.guestEmail?.trim().toLowerCase()===email&&attestedCheckoutRecipient(booking)===email;
}

export const pendingGuestRecoveries=query({args:{token:v.string(),readAttempt:v.optional(v.number())},handler:async(ctx,{token})=>{
 const account=await accountForToken(ctx,token);if(!account||!hasVerifiedRentalEmail(account))return [];
 const [linked, unlinked] = await Promise.all([
  ctx.db.query("bookings").withIndex("by_account_guest_proof", q =>
   q.eq("accountId", account._id).eq("accountAccessRequired", true).eq("accountAccessEmailVerifiedAt", undefined)
  ).order("desc").take(50),
  await hasUniqueVerifiedRentalEmail(ctx,account)
   ? ctx.db.query("bookings").withIndex("by_account_guestEmail",q=>q.eq("accountId",undefined).eq("guestEmail",account.email.trim().toLowerCase())).order("desc").take(50)
   : [],
 ]);
 // A guest checkout with an existing email remains unlinked until the
 // renter redeems a booking-specific email. Show only its recovery control.
 return [...linked,...unlinked].filter(booking=>guestRecoveryEligible(account,booking))
  .sort((a,b)=>b._creationTime-a._creationTime).slice(0,50).map(booking=>{
  const starts = (booking.lineItems ?? []).map(line => line.start).filter(Number.isSafeInteger);
  return { _id: booking._id, start: starts.length ? Math.min(...starts) : null };
 });
}});
export const prepareGuestRecovery=internalMutation({args:{token:v.string(),bookingId:v.id("bookings"),secretHash:v.string()},handler:async(ctx,args)=>{
 const account=await accountForToken(ctx,args.token),booking=await ctx.db.get(args.bookingId);
 if(!account||!booking||!guestRecoveryEligible(account,booking)||!/^[a-f0-9]{64}$/.test(args.secretHash))return null;
 if(!booking.accountId&&!await hasUniqueVerifiedRentalEmail(ctx,account))return null;
 if(!(await bump(ctx,`guest-recovery:${account._id}`,3,3600000)).allowed||!(await bump(ctx,"guest-recovery:global",120,3600000)).allowed)return null;
 const claimId=await ctx.db.insert("account_access_links",{accountId:account._id,recipientEmail:account.email.trim().toLowerCase(),bookingId:booking._id,purpose:"guest_recovery",secretHash:args.secretHash,createdAt:Date.now(),expiresAt:Date.now()+3600000});
 return {email:account.email,claimId};
}});
export const guestRecoveryDeliveryEligible=internalQuery({
 args:{token:v.string(),bookingId:v.id("bookings"),claimId:v.id("account_access_links"),email:v.string()},
 handler:async(ctx,args)=>{
  const [account,booking,link]=await Promise.all([
   accountForToken(ctx,args.token),ctx.db.get(args.bookingId),ctx.db.get(args.claimId),
  ]);
  if(!account||!booking||!link||link.purpose!=="guest_recovery"||link.bookingId!==booking._id||
      link.accountId!==account._id||link.usedAt||link.expiresAt<=Date.now()||
      account.email.trim().toLowerCase()!==args.email.trim().toLowerCase()||!guestRecoveryEligible(account,booking))return false;
  return !!booking.accountId||await hasUniqueVerifiedRentalEmail(ctx,account);
 },
});
/** A paid guest receives a fresh one-use link with each verification notice. */
export const preparePendingVerification=internalMutation({args:{bookingId:v.id("bookings"),secretHash:v.string()},handler:async(ctx,a)=>{
 const booking=await ctx.db.get(a.bookingId);
 if(!booking||booking.verificationProvider!=="didit"||!paidVerificationNoticeOpen(booking)||["verified","rejected"].includes(booking.idVerifyStatus??"")||!/^[a-f0-9]{64}$/.test(a.secretHash))return null;
 if(booking.accountAccessRequired===true&&booking.accountId&&!booking.accountAccessEmailVerifiedAt&&!await paidVerificationRecipient(ctx,booking))return null;
 const account=await ensurePaidBookingAccount(ctx,booking,true);if(!account||account.blockedAt!=null)return null;
 await ctx.db.insert("account_access_links",{accountId:account._id,recipientEmail:account.email.trim().toLowerCase(),bookingId:booking._id,secretHash:a.secretHash,createdAt:Date.now(),expiresAt:Date.now()+24*60*60_000});
 return {email:account.email};
}});
export const prepare=internalMutation({args:{bookingId:v.id("bookings"),secretHash:v.string()},handler:async(ctx,a)=>{
 const b=await ctx.db.get(a.bookingId);if(!b||!["confirmed","active"].includes(b.status)||b.accountAccessEmailSentAt)return null;
 if((b.accountAccessEmailLeaseUntil??0)>Date.now()||(b.accountAccessEmailRetryAt??0)>Date.now())return null;
 const email=b.guestEmail?.trim().toLowerCase();if(!email)return null;
 const account=await ensurePaidBookingAccount(ctx,b);if(!account)return null;
 if(account!.blockedAt!=null)return null;
 const previous=await ctx.db.query("account_access_links").withIndex("by_booking",q=>q.eq("bookingId",b._id)).collect();for(const link of previous)if(!link.usedAt)await ctx.db.patch(link._id,{expiresAt:Date.now()});
 const claimId=await ctx.db.insert("account_access_links",{accountId:account!._id,recipientEmail:account!.email.trim().toLowerCase(),bookingId:b._id,secretHash:a.secretHash,expiresAt:Date.now()+3600000,createdAt:Date.now()});
 await ctx.db.patch(b._id,{accountAccessEmailClaimId:claimId,accountAccessEmailLeaseUntil:Date.now()+5*60000,accountAccessEmailRetryAt:Date.now()+5*60000,accountAccessEmailAttempts:(b.accountAccessEmailAttempts??0)+1});
 return{email:account.email,bookingId:b._id,claimId};
}});
/** Park the claim before calling mail. Only provider-confirmed rejection can make it retryable. */
export const beginRentalAccessDispatch=internalMutation({args:{bookingId:v.id("bookings"),claimId:v.id("account_access_links"),email:v.string()},handler:async(ctx,{bookingId,claimId,email})=>{
 const [booking,claim]=await Promise.all([ctx.db.get(bookingId),ctx.db.get(claimId)]);
 const remainingLease = (booking?.accountAccessEmailLeaseUntil ?? 0) - Date.now();
 if(!booking||!claim||claim.bookingId!==booking._id||booking.accountId!==claim.accountId||
    booking.accountAccessEmailClaimId!==claimId||booking.accountAccessEmailSentAt||booking.cancellationDecision||
    !["confirmed","active"].includes(booking.status)||claim.usedAt||claim.expiresAt<=Date.now()||
    remainingLease<=0||booking.accountAccessEmailRetryAt===Number.MAX_SAFE_INTEGER)return false;
 const account=await ctx.db.get(claim.accountId);
 if(!account||account.blockedAt!=null||account.email.trim().toLowerCase()!==email.trim().toLowerCase())return false;
 await ctx.db.patch(bookingId,{accountAccessEmailRetryAt:Number.MAX_SAFE_INTEGER});
 await ctx.scheduler.runAfter(remainingLease, internal.accountClaims.uncertainRentalAccess, {bookingId,claimId});
 return true;
}});
export const uncertainRentalAccess=internalMutation({args:{bookingId:v.id("bookings"),claimId:v.id("account_access_links")},handler:async(ctx,{bookingId,claimId})=>{
 const booking=await ctx.db.get(bookingId);
 if(!booking||booking.accountAccessEmailClaimId!==claimId||booking.accountAccessEmailSentAt||booking.accountAccessEmailRetryAt!==Number.MAX_SAFE_INTEGER)return;
 const settled = {...booking,accountAccessEmailLeaseUntil:undefined};
 if(!await currentUncertainRentalAccessClaim(ctx,settled))return;
 await ctx.db.patch(bookingId,{accountAccessEmailLeaseUntil:undefined});
 await queueOwnerNotification(ctx,{eventKey:`rental-access-email-uncertain:${bookingId}:${claimId}`,kind:"email_failure",bookingId,
  title:"Rental access email delivery unclear",body:"Open the rental to share its sign-in page if the renter still needs access."});
}});
export const sent=internalMutation({args:{bookingId:v.id("bookings"),claimId:v.id("account_access_links")},handler:async(ctx,{bookingId,claimId})=>{
 const b=await ctx.db.get(bookingId);if(b?.accountAccessEmailClaimId===claimId)await ctx.db.patch(bookingId,{accountAccessEmailSentAt:Date.now(),accountAccessEmailRetryAt:undefined,accountAccessEmailLeaseUntil:undefined});
}});
export const failed=internalMutation({args:{bookingId:v.id("bookings"),claimId:v.id("account_access_links")},handler:async(ctx,{bookingId,claimId})=>{
 const b=await ctx.db.get(bookingId);if(!b||b.accountAccessEmailSentAt||b.accountAccessEmailClaimId!==claimId)return;
 await ctx.db.patch(bookingId,{accountAccessEmailLeaseUntil:undefined,accountAccessEmailRetryAt:Date.now()+Math.min(30,2**Math.min(10,(b.accountAccessEmailAttempts??1)-1))*60000});
}});
export const dueRentalAccess=internalQuery({args:{},handler:async(ctx)=>{
 const rows=await ctx.db.query("bookings").withIndex("by_account_access_retry",q=>q.gt("accountAccessEmailRetryAt",0).lte("accountAccessEmailRetryAt",Date.now())).take(100);
 return rows.filter(b=>!b.accountAccessEmailSentAt&&["confirmed","active"].includes(b.status)&&(b.accountAccessEmailLeaseUntil??0)<=Date.now()).map(b=>b._id);
}});
export const exchange=internalMutation({args:{secretHash:v.string(),sessionToken:v.string()},handler:async(ctx,a)=>{
 const link=await ctx.db.query("account_access_links").withIndex("by_hash",q=>q.eq("secretHash",a.secretHash)).unique();
 const now = Date.now();
 if(!link||link.usedAt||link.expiresAt<=now){
  let recoveryBookingId;
  // Keep the exact sign-in destination briefly after expiry or redemption.
  // The bearer remains consumed and cannot create a session or prove ownership.
  const unavailableSince = link?.usedAt ?? link?.expiresAt;
  if(link?.bookingId&&link.purpose===undefined&&typeof unavailableSince==="number"&&
      Number.isSafeInteger(unavailableSince)&&unavailableSince>0&&unavailableSince<=now&&now-unavailableSince<24*60*60_000){
   const [booking, account] = await Promise.all([ctx.db.get(link.bookingId), ctx.db.get(link.accountId)]);
   const confirmedRecovery = booking && ["confirmed", "active"].includes(booking.status) &&
     renterRentalActionReady(booking) && !booking.cancellationDecision && !booking.returnDecision && !booking.returnedAt;
   if(booking&&account&&account.blockedAt==null&&
      booking.guestEmail?.trim().toLowerCase()===account.email.trim().toLowerCase()&&
      booking.verificationProvider==="didit"&&(paidVerificationNoticeOpen(booking,now)||confirmedRecovery)&&
      (booking.accountAccessRequired!==true||!!attestedCheckoutRecipient(booking))&&
      (booking.accountId===link.accountId||
        !booking.accountId&&guestRecoveryEligible(account,booking)&&await hasUniqueVerifiedRentalEmail(ctx,account)))
    recoveryBookingId=booking._id;
  }
  throw new ConvexError({code:"ACCESS_LINK_EXPIRED",message:"This sign-in link has expired or has already been used.",...(recoveryBookingId?{recoveryBookingId}:{})});
 }
 const account=await ctx.db.get(link.accountId);if(!account)throw new ConvexError({code:"ACCESS_LINK_INVALID",message:"This sign-in link is no longer valid."});
 if(account.blockedAt!=null)throw new ConvexError({code:"ACCOUNT_BLOCKED",message:"Please contact DB Cinema Rentals for help with your account."});
 const recipientEmail=link.recipientEmail??link.signInOutbox?.recipientEmail;
 // Legacy links without a recorded recipient cannot prove that the current
 // account email received the link. Request a fresh link instead.
 if(!recipientEmail||account.email.trim().toLowerCase()!==recipientEmail)
  throw new ConvexError({code:"ACCESS_LINK_INVALID",message:"This sign-in link is no longer valid. Request a new link."});
 if(link.signInOutbox&&account.email.trim().toLowerCase()!==link.signInOutbox.recipientEmail)throw new ConvexError({code:"ACCESS_LINK_INVALID",message:"This sign-in link is no longer valid."});
 if(link.purpose==="guest_recovery"){
  const rental=link.bookingId?await ctx.db.get(link.bookingId):null;
  if(!guestRecoveryEligible(account,rental))
   throw new ConvexError({code:"ACCESS_LINK_EXPIRED",message:"This rental link is no longer valid. Open My rentals to check your access."});
 }
 if(link.bookingId){const booking=await ctx.db.get(link.bookingId);if(!booking || (booking.accountId && booking.accountId!==account._id) || (booking.accountAccessRequired===true&&!attestedCheckoutRecipient(booking)&&!await previouslyVerifiedLegacyGuest(ctx,booking)) || ((!booking.accountId || booking.accountAccessRequired===true) && (!booking.guestEmail || booking.guestEmail.trim().toLowerCase()!==account.email.trim().toLowerCase())))throw new ConvexError({code:"ACCESS_LINK_INVALID",message:"This sign-in link is no longer valid."});}
 if(link.purpose==="signup"&&(account.emailVerifiedAt||account.hash!==link.credentialHash))throw new ConvexError({code:"ACCESS_LINK_EXPIRED",message:"This signup link is no longer valid. Request a new sign-in link."});
 if(account.emailVerificationRequired===true){
  // A rental/sign-in email proves ownership but must not activate a password
  // registered by somebody else before the real email owner arrived.
  if(link.purpose!=="signup")await ctx.db.patch(account._id,{hash:undefined,salt:undefined});
  const sessions=await ctx.db.query("sessions").withIndex("by_account",q=>q.eq("accountId",account._id)).collect();for(const session of sessions)await ctx.db.delete(session._id);
 }
 const needsVerificationRecovery=!account.emailVerifiedAt||account.emailVerificationRequired;
 let needsRentalVerificationRecovery=false;
 await ctx.db.patch(account._id,{emailVerifiedAt:Date.now(),emailVerificationRequired:false});
 if(link.bookingId){
  const booking=await ctx.db.get(link.bookingId);
  if(booking&&!booking.accountId&&booking.accountAccessRequired===true){
   const verifiedAccount=await ctx.db.get(account._id);
   if(!verifiedAccount||!await hasUniqueVerifiedRentalEmail(ctx,verifiedAccount))throw new ConvexError({code:"ACCESS_LINK_INVALID",message:"This sign-in link cannot be used until the account email is resolved."});
   const threads=await ctx.db.query("chat_threads").withIndex("by_booking_updated",q=>q.eq("bookingId",booking._id)).take(21);
   if(threads.length>20||threads.some(thread=>thread.accountId!==account._id))throw new ConvexError({code:"ACCESS_LINK_INVALID",message:"This rental needs team assistance before it can be linked."});
   await ctx.db.patch(booking._id,{accountId:account._id,accountAccessEmailVerifiedAt:Date.now(),...checkoutPhotoRevisionPatch(booking,verifiedAccount)});
   const missingContact=missingCheckoutContactPatch(verifiedAccount,booking,await checkoutCustomerForAccount(ctx,booking,verifiedAccount.email));
   if(Object.keys(missingContact).length)await ctx.db.patch(account._id,missingContact);
   needsRentalVerificationRecovery=true;
   await linkVerificationCopies(ctx,booking._id,account._id);
  }
  else if(booking?.accountAccessRequired===true&&booking.accountId===account._id&&booking.guestEmail?.trim().toLowerCase()===account.email.trim().toLowerCase()){
   needsRentalVerificationRecovery=!booking.accountAccessEmailVerifiedAt;
   await ctx.db.patch(booking._id,{accountAccessEmailVerifiedAt:booking.accountAccessEmailVerifiedAt??Date.now(),...checkoutPhotoRevisionPatch(booking,account)});
   const missingContact=missingCheckoutContactPatch(account,booking,await checkoutCustomerForAccount(ctx,booking,account.email));
   if(Object.keys(missingContact).length)await ctx.db.patch(account._id,missingContact);
   await linkVerificationCopies(ctx,booking._id,account._id);
  }
  if(guestVerificationReuseEnabled() && booking?.accountAccessRequired===true&&(booking.diditCreationUnknown||booking.diditRecoveredUnusedSessionId||booking.diditSessionId||booking.diditSessionClaim))
   await recordGuestDiditFence(ctx,account._id,booking._id);
  if(guestVerificationReuseEnabled() && booking?.accountAccessRequired===true && !booking.diditCreationUnknown && !booking.diditSessionClaim && !booking.diditSessionId && !booking.diditRecoveredUnusedSessionId)
   await ctx.scheduler.runAfter(0,internal.didit.reuseVerification,{bookingId:booking._id});
  if(booking?.accountAccessRequired===true&&["confirmed","active","returned"].includes(booking.status)&&hasValidPaidCheckoutTimestamp(booking)){
   if(!account.firstRentalPaidAt)await ctx.db.patch(account._id,{firstRentalPaidAt:booking.checkoutPaidAt});
   if(account.membershipPerksPendingBookingId===booking._id)await ctx.db.patch(account._id,{membershipPerksPendingBookingId:undefined});
  }
 }
 if(link.bookingId){await wakeCheckoutPhotoRecovery(ctx,link.bookingId,await ctx.db.get(account._id));try{const booking=await ctx.db.get(link.bookingId);if(booking?.checkoutPhotoAutoAdopt===true)await ctx.scheduler.runAfter(0,(internal as any).checkoutPhotoAdoption.autoAdopt,{accountId:account._id,bookingId:link.bookingId});}catch{}}
 await enqueueVerifiedGuestClaims(ctx,account._id);
 if(needsVerificationRecovery||needsRentalVerificationRecovery){
  await ctx.scheduler.runAfter(0,internal.verificationArchive.linkVerifiedAccount,{accountId:account._id,cursor:null});
  await ctx.scheduler.runAfter(0,internal.emailInbox.linkVerifiedHistory,{accountId:account._id,cursor:null});
 }
 if(link.bookingId){
  const confirmedBooking=await ctx.db.get(link.bookingId);
  await queueConfirmedDiditEmailAfterEmailProof(ctx,confirmedBooking,await ctx.db.get(account._id));
 }
 await ctx.db.patch(link._id,{usedAt:Date.now()});await ctx.db.insert("sessions",{accountId:account._id,token:a.sessionToken,createdAt:Date.now(),expiresAt:Date.now()+90*86400000});return{token:a.sessionToken,bookingId:link.bookingId};
}});
