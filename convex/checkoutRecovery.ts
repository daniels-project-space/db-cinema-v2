import {
  mutation,
  query,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { v, type ObjectType } from "convex/values";
import {
  dates,
  linesValid,
  requireAccount,
  londonDay,
  kitDetails,
} from "./lib/kitPlanning";
import { bump } from "./rateLimit";
import { basketKey, recoveryBookingState, recoveryBookingsForAccount } from "./lib/checkoutRecovery";
import {quote} from "./lib/pricing";
import {listingImages} from "./lib/catalogImages";
import { rentalPricingDays } from "../shared/rentalDuration";
import { rentalCheckoutReady } from "./lib/rentalCheckoutReadiness";
import { londonRentalInstant } from "../shared/rentalWindow";
import { recoveryCodeAvailable } from "./lib/recoveryCode";
import { recoveryConsentVersion } from "../shared/recoveryConsentVersion";
import { recoveryBasketSnapshot, recoveryBasketVersion } from "../shared/recoveryBasketVersion";
import { checkoutRecoveryGuestToken, checkoutRecoveryLinkSecret, equalRecoveryTokens } from "../shared/checkoutRecoveryGuestToken";
import { CHECKOUT_RECOVERY_MAX_LINES, verifyCheckoutRecoveryIngress, type CheckoutRecoveryIngressProof } from "../shared/checkoutRecoveryIngress";
const DAY_MS = 86400000;
const WEEK_MS = 7 * DAY_MS;
const ACTIVITY_WRITE_INTERVAL_MS = 5 * 60000;
const EMAIL_RETRY_WINDOW_MS = 23 * 60 * 60000;
const RECOVERY_RECHECK_DELAY_MS = 15 * 60000;

function recoveryWindowElapsed(lines: {start:number;pickupTime?:string}[], now:number) {
  const today = londonDay(now);
  return lines.some(line => {
    if (line.start < today) return true;
    if (!line.pickupTime) return false;
    try { return londonRentalInstant(line.start, line.pickupTime) <= now; }
    catch { return true; }
  });
}

function followupDueAt(updatedAt:number,stage:"day_one"|"week_one") {
  return updatedAt + (stage === "day_one" ? DAY_MS : WEEK_MS);
}

function recoveryExpiry(lines:any[],now:number) {
  return Math.min(now + 8 * DAY_MS, Math.min(...lines.map((line:any)=>line.start)) + DAY_MS);
}

async function recoveryEmailRateKey(email:string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function relatedGuestRecoveryBookings(ctx:any,recovery:any) {
  const bookings = await ctx.db.query("bookings").withIndex("by_guestEmail",(q:any)=>q.eq("guestEmail",recovery.guestEmail)).collect();
  const related = bookings.filter((booking:any)=>basketKey(booking.lineItems)===basketKey(recovery.lines));
  if(recovery.bookingId) {
    const linked=await ctx.db.get(recovery.bookingId);
    if(linked&&!related.some((booking:any)=>booking._id===linked._id))related.push(linked);
  }
  return related;
}

async function stopGuestRecovery(ctx:any,row:any,now=Date.now()) {
  await ctx.db.patch(row._id,{state:"stopped",followupStage:"complete",emailFollowupConsentAt:undefined,guestEmail:undefined,guestSessionId:undefined,leaseUntil:undefined,purgeAt:row.purgeAt??now+7*DAY_MS});
}

async function relatedRecoveryBookings(ctx:any, recovery:any, account:any) {
  const bookings = await recoveryBookingsForAccount(ctx, account);
  const related = bookings.filter((booking:any) => basketKey(booking.lineItems) === basketKey(recovery.lines));
  if (recovery.bookingId) {
    const linked = await ctx.db.get(recovery.bookingId);
    if (linked && !related.some((booking:any) => booking._id === linked._id)) related.push(linked);
  }
  return related;
}

const line = v.object({
  listingId: v.id("listings"),
  qty: v.number(),
  start: v.number(),
  end: v.number(),pickupTime:v.optional(v.string()),returnTime:v.optional(v.string()),offerType:v.optional(v.literal("checkout-accessory-v1")),
});
export const sync = mutation({
  // Follow-up mail is sent only after the renter opts in for the current basket.
  args: { token: v.string(), enabled: v.optional(v.boolean()), emailFollowupConsent: v.optional(v.boolean()), optInVersion: v.optional(v.string()), basketVersion: v.optional(v.string()), lines: v.array(line) },
  handler: async (ctx, a) => {
    const account = await requireAccount(ctx, a.token);
    const rows = await ctx.db
      .query("checkout_recoveries")
      .withIndex("by_account", (q) => q.eq("accountId", account._id))
      .collect();
    const current = rows.find((r) => r.state !== "stopped");
    const latest = current ?? rows.at(-1);
    if (!a.lines.length) {
      if (!rows.length) {
        const now=Date.now();
        await ctx.db.insert("checkout_recoveries",{accountId:account._id,lines:[],consentAt:0,consentRevision:1,updatedAt:now,dueAt:now,expiresAt:now,state:"stopped",followupStage:"complete",attempts:0});
      } else if (!current && latest) {
        await ctx.db.patch(latest._id,{consentRevision:(latest.consentRevision??0)+1});
      }
      for (const r of rows)
        if (r.state !== "stopped")
          await ctx.db.patch(r._id, {
            state: "stopped",
            followupStage: "complete",
            emailFollowupConsentAt: undefined,
            leaseUntil: undefined,
            consentRevision:(r.consentRevision??0)+1,
          });
      return null;
    }
    linesValid(a.lines, CHECKOUT_RECOVERY_MAX_LINES);
    for (const l of a.lines) dates(l.start, l.end);
    for (const l of a.lines)
      if (!(await ctx.db.get(l.listingId))) throw new Error("Item not found.");
    const emailFollowupConsent = a.emailFollowupConsent ?? !!(current?.emailFollowupConsentAt && current.followupStage !== "complete");
    if (!emailFollowupConsent) {
      if(a.emailFollowupConsent === false && a.basketVersion !== undefined && a.basketVersion !== recoveryBasketVersion(current))
        throw new Error("Your saved basket changed. Review it before saving again.");
      if(a.emailFollowupConsent === false && a.optInVersion !== undefined && a.optInVersion !== recoveryConsentVersion(latest))
        throw new Error("Basket reminder consent changed. Please select the option again.");
      if (a.emailFollowupConsent === false && latest)
        await ctx.db.patch(latest._id, {
          state: latest.state === "stopped" ? "stopped" : "sent",
          followupStage: "complete",
          emailFollowupConsentAt: undefined,
          leaseUntil: undefined,
          consentRevision: (latest.consentRevision ?? 0) + 1,
        });
      else if(a.emailFollowupConsent === false && !latest){
        const now=Date.now();
        await ctx.db.insert("checkout_recoveries",{accountId:account._id,lines:a.lines,consentAt:0,consentRevision:1,updatedAt:now,dueAt:now,expiresAt:recoveryExpiry(a.lines,now),state:"stopped",followupStage:"complete",attempts:0});
      }
      return current?._id ?? null;
    }
    const isNewConsent = !current?.emailFollowupConsentAt || current.followupStage === "complete";
    if(isNewConsent && rows.length && a.optInVersion !== recoveryConsentVersion(latest))
      throw new Error("Basket reminder consent changed. Please select the option again.");
    if (!isNewConsent && current && recoveryBasketSnapshot(current.lines)!==recoveryBasketSnapshot(a.lines)) {
      if (a.basketVersion === undefined) throw new Error("Refresh the page to update your saved basket.");
      if (a.basketVersion !== recoveryBasketVersion(current)) throw new Error("Your saved basket changed. Review it before saving again.");
    }
    if (!isNewConsent && !(await bump(ctx,`basket-activity:${account._id}`,60,60000)).allowed)
      throw new Error("Please wait before updating your basket again.");
    // Never re-arm a completed/cancelled checkout from another open browser tab.
    const bookings = await recoveryBookingsForAccount(ctx,account);
    const linked = rows.filter(
      (r) => r.bookingId && basketKey(r.lines) === basketKey(a.lines),
    );
    let alreadyUsed = false;
    for (const row of linked)
      if (recoveryBookingState(await ctx.db.get(row.bookingId!)) === "stopped")
        alreadyUsed = true;
    if (
      alreadyUsed ||
      bookings.some(
        (b) =>
          basketKey(b.lineItems) === basketKey(a.lines) &&
          recoveryBookingState(b) === "stopped",
      )
    ) {
      if (current) await ctx.db.patch(current._id,{state:"stopped",followupStage:"complete",emailFollowupConsentAt:undefined,leaseUntil:undefined});
      return null;
    }
    if (current && basketKey(current.lines) === basketKey(a.lines)) {
      const now=Date.now();
      const changed=recoveryBasketSnapshot(current.lines)!==recoveryBasketSnapshot(a.lines);
      if (changed || !current.emailFollowupConsentAt || current.followupStage === "complete") {
        await ctx.db.patch(current._id,{
          lines:a.lines,
          basketRevision:(current.basketRevision??0)+1,
          updatedAt:now,
          dueAt:followupDueAt(now,"day_one"),
          expiresAt:recoveryExpiry(a.lines,now),
          state:"waiting",
          followupStage:"day_one",
          emailFollowupConsentAt:current.followupStage === "complete" ? now : current.emailFollowupConsentAt ?? now,
          consentAt:current.followupStage === "complete" ? Math.max(now,current.consentAt+1) : current.consentAt,
          attempts:0,
          attemptStartedAt:undefined,
          leaseUntil:undefined,
        });
      } else if(current.state === "waiting" && now - current.updatedAt >= ACTIVITY_WRITE_INTERVAL_MS) {
        const stage = current.followupStage === "week_one" ? "week_one" : "day_one";
        await ctx.db.patch(current._id,{
          lines:a.lines,
          updatedAt:now,
          dueAt:followupDueAt(now,stage),
          expiresAt:recoveryExpiry(a.lines,now),
          attempts:0,
          attemptStartedAt:undefined,
          leaseUntil:undefined,
        });
      }
      return current._id;
    }
    if (!(await bump(ctx, `checkout-recovery:${account._id}`, 30, 3600000)).allowed)
      throw new Error("Please wait before saving another checkout.");
    if (current)
      await ctx.db.patch(current._id, {
        state: "stopped",
        followupStage: "complete",
        emailFollowupConsentAt: undefined,
        leaseUntil: undefined,
      });
    const now = Date.now();
    return ctx.db.insert("checkout_recoveries", {
      accountId: account._id,
      lines: a.lines,
      consentAt: now,
      emailFollowupConsentAt: now,
      followupStage: "day_one",
      updatedAt: now,
      dueAt: followupDueAt(now,"day_one"),
      expiresAt: recoveryExpiry(a.lines,now),
      state: "waiting",
      attempts: 0,
    });
  },
});
export const syncGuest = mutation({
  args: {
    email: v.string(),
    sessionId: v.string(),
    emailFollowupConsent: v.boolean(),
    lines: v.array(line),
    proof: v.object({ issuedAt: v.number(), nonce: v.string(), ipDigest: v.string(), signature: v.string() }),
  },
  handler: async (ctx, args) => {
    const ingressSecret=process.env.CHECKOUT_RECOVERY_INGRESS_SECRET?.trim()??"";
    if(!await verifyCheckoutRecoveryIngress(args,args.proof as CheckoutRecoveryIngressProof,ingressSecret))
      throw Error("Basket reminders are temporarily unavailable.");
    const sessionId=args.sessionId.trim();
    if(!/^[a-f0-9-]{36}$/i.test(sessionId))return {accepted:true};
    const sessionRows=await ctx.db.query("checkout_recoveries").withIndex("by_guest_session",q=>q.eq("guestSessionId",sessionId)).collect();
    const current=sessionRows.find(row=>row.state!=="stopped");
    if(!args.emailFollowupConsent||!args.lines.length){
      for(const row of sessionRows)await ctx.db.delete(row._id);
      return {accepted:true};
    }
    const email=args.email.trim().toLowerCase();
    if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return {accepted:true};
    if(!checkoutRecoveryLinkSecret()||process.env.CHECKOUT_RECOVERY_ENABLED!=="true"||process.env.RENTAL_CHECKOUT_ENABLED!=="true"||process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS!=="vercel-direct")return {accepted:true};
    const now=Date.now();
    const emailKey=await recoveryEmailRateKey(email);
    const nonceKey=await recoveryEmailRateKey(args.proof.nonce);
    const limits=[
      await bump(ctx,`basket-guest-nonce:${nonceKey}`,1,10*60*1000),
      await bump(ctx,`basket-guest-ip:${args.proof.ipDigest}`,10,60*60*1000),
      await bump(ctx,"basket-guest-global",200,60*60*1000),
    ];
    if(limits.some(result=>!result.allowed))return {accepted:true};
    linesValid(args.lines,CHECKOUT_RECOVERY_MAX_LINES);
    for(const item of args.lines)dates(item.start,item.end);
    for(const item of args.lines)if(!(await ctx.db.get(item.listingId)))return {accepted:true};
    if(await ctx.db.query("accounts").withIndex("by_email",q=>q.eq("email",email)).first())return {accepted:true};

    const emailChanged=Boolean(current&&current.guestEmail!==email);
    const needsNewConsent=!current||current.followupStage==="complete"||emailChanged;
    if(needsNewConsent){
      const consentLimits=[
        await bump(ctx,`basket-guest-email:${emailKey}`,1,DAY_MS),
        await bump(ctx,`basket-guest-session:${sessionId}`,10,60*60*1000),
      ];
      if(consentLimits.some(result=>!result.allowed))return {accepted:true};
    }
    const changed=!current||JSON.stringify(current.lines)!==JSON.stringify(args.lines)||emailChanged;
    if(current){
      if(changed||!current.emailFollowupConsentAt||current.followupStage==="complete"){
        const newMailboxConfirmation=needsNewConsent;
        const consentAt=needsNewConsent?now:current.consentAt;
        const expiresAt=recoveryExpiry(args.lines,now);
        const pendingConfirmation = newMailboxConfirmation || current.state === "pending_confirmation";
        await ctx.db.patch(current._id,{guestEmail:email,guestSessionId:sessionId,lines:args.lines,consentAt,emailFollowupConsentAt:newMailboxConfirmation?undefined:current.emailFollowupConsentAt??consentAt,updatedAt:now,dueAt:followupDueAt(now,"day_one"),expiresAt,purgeAt:expiresAt+7*DAY_MS,state:pendingConfirmation?"pending_confirmation":"waiting",followupStage:"day_one",attempts:0,attemptStartedAt:undefined,leaseUntil:undefined,guestConfirmationLeaseUntil:needsNewConsent?undefined:current.guestConfirmationLeaseUntil,guestConfirmationDueAt:needsNewConsent?undefined:current.guestConfirmationDueAt,guestConfirmationAttempts:needsNewConsent?0:current.guestConfirmationAttempts,guestConfirmationStartedAt:needsNewConsent?undefined:current.guestConfirmationStartedAt,guestConfirmationSentAt:needsNewConsent?undefined:current.guestConfirmationSentAt,guestConfirmationAmbiguousAt:needsNewConsent?undefined:current.guestConfirmationAmbiguousAt,deliveredAt:undefined,bookingId:undefined});
        if(needsNewConsent)await ctx.scheduler.runAfter(0,internal.checkoutRecoveryMail.sendGuestConfirmation,{id:current._id});
      }else if(current.state==="waiting"&&now-current.updatedAt>=ACTIVITY_WRITE_INTERVAL_MS){
        const stage=current.followupStage==="week_one"?"week_one":"day_one";
        const expiresAt=recoveryExpiry(args.lines,now);
        await ctx.db.patch(current._id,{lines:args.lines,updatedAt:now,dueAt:followupDueAt(now,stage),expiresAt,purgeAt:expiresAt+7*DAY_MS,attempts:0,attemptStartedAt:undefined,leaseUntil:undefined});
      }
      return {accepted:true};
    }
    const expiresAt=recoveryExpiry(args.lines,now);
    const id=await ctx.db.insert("checkout_recoveries",{guestEmail:email,guestSessionId:sessionId,lines:args.lines,consentAt:now,followupStage:"day_one",updatedAt:now,dueAt:followupDueAt(now,"day_one"),expiresAt,purgeAt:expiresAt+7*DAY_MS,state:"pending_confirmation",attempts:0,guestConfirmationAttempts:0});
    await ctx.scheduler.runAfter(0,internal.checkoutRecoveryMail.sendGuestConfirmation,{id});
    return {accepted:true};
  },
});

export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const a = await requireAccount(ctx, token);
    const rows = await ctx.db
      .query("checkout_recoveries")
      .withIndex("by_account", (q) => q.eq("accountId", a._id))
      .collect();
    return rows.find((r) => r.state !== "stopped") ?? rows.at(-1) ?? null;
  },
});
export const resume = query({
  args: { token: v.string(), id: v.string() },
  handler: async (ctx, a) => {
    const account = await requireAccount(ctx, a.token);
    const id=ctx.db.normalizeId("checkout_recoveries",a.id);
    const r=id?await ctx.db.get(id):null;
    if (
      !r ||
      r.accountId !== account._id ||
      r.state === "stopped" ||
      r.expiresAt <= Date.now()
    )
      return null;
    if (
      r.bookingId &&
      recoveryBookingState(await ctx.db.get(r.bookingId)) !== "recoverable"
    )
      return null;
    return {
      title: "Your saved checkout",
      lines: r.lines,
      emailFollowupsEnabled: Boolean(r.emailFollowupConsentAt && r.followupStage !== "complete"),
      items: await kitDetails(ctx, r.lines),
      cartLines: await Promise.all(r.lines.map(async line=>{
        const listing=await ctx.db.get(line.listingId);if(!listing?.active||listing.suppressed)return null;
        const days=rentalPricingDays(line.start,line.end,line.pickupTime,line.returnTime),price=quote(listing.pricing,days);
        return {listingId:line.listingId,qty:line.qty,title:listing.title,slug:listing.slug,heroImage:listingImages(listing)[0]??null,imageSources:listingImages(listing),
          start:new Date(line.start).toISOString().slice(0,10),end:new Date(line.end).toISOString().slice(0,10),
          pickupTime:line.pickupTime,returnTime:line.returnTime,offerType:line.offerType,days,perDay:price.perDay,total:price.total,deposit:listing.depositAmount};
      })),
    };
  },
});

export const mineGuest = query({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    if (!/^[a-f0-9-]{36}$/i.test(sessionId)) return null;
    const rows = await ctx.db.query("checkout_recoveries").withIndex("by_guest_session", (q) => q.eq("guestSessionId", sessionId)).collect();
    const row = rows.find((item) => item.state !== "stopped" && item.guestEmail && item.emailFollowupConsentAt && item.expiresAt > Date.now() && (item.purgeAt === undefined || item.purgeAt > Date.now()));
    return row ? { guestEmail: row.guestEmail, lines: row.lines, emailFollowupConsentAt: row.emailFollowupConsentAt, followupStage: row.followupStage } : null;
  },
});

export const resumeGuest = query({
  args: { id: v.string(), token: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("checkout_recoveries", args.id);
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.accountId || !row.guestEmail || !row.guestSessionId || row.state === "stopped" || row.expiresAt <= Date.now() || row.purgeAt !== undefined && row.purgeAt <= Date.now()) return null;
    const expected = await checkoutRecoveryGuestToken(row._id, row.consentAt, row.guestSessionId, row.guestEmail, checkoutRecoveryLinkSecret());
    if (!equalRecoveryTokens(args.token, expected)) return null;
    if (row.state === "pending_confirmation") return { title: "Confirm basket reminders", confirmationRequired: true };
    if (!row.emailFollowupConsentAt) return null;
    if (row.bookingId && recoveryBookingState(await ctx.db.get(row.bookingId)) !== "recoverable") return null;
    const items = await kitDetails(ctx, row.lines);
    const cartLines = await Promise.all(row.lines.map(async (item) => {
      const listing = await ctx.db.get(item.listingId);
      if (!listing?.active || listing.suppressed) return null;
      const days = rentalPricingDays(item.start, item.end, item.pickupTime, item.returnTime);
      const price = quote(listing.pricing, days);
      return { listingId: item.listingId, qty: item.qty, title: listing.title, slug: listing.slug, heroImage: listingImages(listing)[0] ?? null, imageSources: listingImages(listing), start: new Date(item.start).toISOString().slice(0, 10), end: new Date(item.end).toISOString().slice(0, 10), pickupTime: item.pickupTime, returnTime: item.returnTime, offerType: item.offerType, days, perDay: price.perDay, total: price.total, deposit: listing.depositAmount };
    }));
    return { title: "Your saved kit", confirmationRequired: false, lines: row.lines, emailFollowupsEnabled: row.followupStage !== "complete", items, cartLines };
  },
});

export const confirmGuest = mutation({
  args: { id: v.string(), token: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("checkout_recoveries", args.id), row = id ? await ctx.db.get(id) : null, now = Date.now();
    if (process.env.CHECKOUT_RECOVERY_ENABLED !== "true" || process.env.RENTAL_CHECKOUT_ENABLED !== "true" || !row || row.accountId || !row.guestEmail || !row.guestSessionId || row.state !== "pending_confirmation" || row.expiresAt <= now || row.purgeAt !== undefined && row.purgeAt <= now) return { confirmed: false };
    const expected = await checkoutRecoveryGuestToken(row._id, row.consentAt, row.guestSessionId, row.guestEmail, checkoutRecoveryLinkSecret());
    if (!equalRecoveryTokens(args.token, expected)) return { confirmed: false };
    if (await ctx.db.query("accounts").withIndex("by_email", (q) => q.eq("email", row.guestEmail!)).first()) {
      await stopGuestRecovery(ctx, row, now);
      return { confirmed: false };
    }
    const related = await relatedGuestRecoveryBookings(ctx, row);
    if (related.some((booking: any) => recoveryBookingState(booking) !== "recoverable")) {
      await stopGuestRecovery(ctx, row, now);
      return { confirmed: false };
    }
    const previousRows = await ctx.db.query("checkout_recoveries").withIndex("by_guest_email", (q) => q.eq("guestEmail", row.guestEmail!)).collect();
    for (const previous of previousRows) if (previous._id !== row._id && previous.state !== "stopped") await stopGuestRecovery(ctx, previous, now);
    await ctx.db.patch(row._id, { state: "waiting", emailFollowupConsentAt: now, guestConfirmationLeaseUntil: undefined, guestConfirmationDueAt: undefined, updatedAt: now, dueAt: followupDueAt(now, "day_one"), followupStage: "day_one", attempts: 0, attemptStartedAt: undefined, leaseUntil: undefined });
    return { confirmed: true };
  },
});

export const disableGuestFollowups = mutation({
  args: { id: v.string(), token: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("checkout_recoveries", args.id), row = id ? await ctx.db.get(id) : null;
    if (!row || row.accountId || !row.guestEmail || !row.guestSessionId || row.state === "stopped") return false;
    const expected = await checkoutRecoveryGuestToken(row._id, row.consentAt, row.guestSessionId, row.guestEmail, checkoutRecoveryLinkSecret());
    if (!equalRecoveryTokens(args.token, expected)) return false;
    await ctx.db.delete(row._id);
    return true;
  },
});

export const _purgeExpiredGuests = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("checkout_recoveries").withIndex("by_purge", (q) => q.lte("purgeAt", Date.now())).take(100);
    let purged = 0;
    for (const row of rows) if (!row.accountId && row.purgeAt !== undefined && row.purgeAt <= Date.now()) { await ctx.db.delete(row._id); purged++; }
    return { purged };
  },
});

export const _claimGuestConfirmation = internalMutation({
  args: { id: v.id("checkout_recoveries") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id), now = Date.now();
    if (!row || row.state !== "pending_confirmation" || row.accountId || !row.guestEmail || !row.guestSessionId || row.guestConfirmationSentAt || row.guestConfirmationAmbiguousAt || (row.guestConfirmationLeaseUntil ?? 0) > now) return null;
    if (process.env.CHECKOUT_RECOVERY_ENABLED !== "true" || process.env.RENTAL_CHECKOUT_ENABLED !== "true" || process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS !== "vercel-direct" || !checkoutRecoveryLinkSecret() || !process.env.CHECKOUT_RECOVERY_INGRESS_SECRET) return null;
    if (row.expiresAt <= now || recoveryWindowElapsed(row.lines, now) || (row.guestConfirmationAttempts ?? 0) >= 3) { await stopGuestRecovery(ctx, row, now); return null; }
    if ((row.guestConfirmationAttempts ?? 0) > 0 && (!row.guestConfirmationStartedAt || row.guestConfirmationStartedAt > now || now - row.guestConfirmationStartedAt >= EMAIL_RETRY_WINDOW_MS)) {
      await ctx.db.patch(id, { guestConfirmationAmbiguousAt: now, guestConfirmationLeaseUntil: undefined, guestConfirmationDueAt: undefined });
      return null;
    }
    if (row.guestConfirmationDueAt !== undefined && row.guestConfirmationDueAt > now) {
      await ctx.scheduler.runAfter(row.guestConfirmationDueAt - now, internal.checkoutRecoveryMail.sendGuestConfirmation, { id });
      return null;
    }
    if ((await ctx.db.query("settings").first())?.acceptingOrders === false) return null;
    if (await ctx.db.query("accounts").withIndex("by_email", (q) => q.eq("email", row.guestEmail!)).first()) { await stopGuestRecovery(ctx, row, now); return null; }
    const related = await relatedGuestRecoveryBookings(ctx, row);
    if (related.some((booking: any) => recoveryBookingState(booking) === "stopped")) { await stopGuestRecovery(ctx, row, now); return null; }
    if (related.some((booking: any) => recoveryBookingState(booking) === "waiting")) {
      const dueAt = now + 15 * 60 * 1000;
      await ctx.db.patch(id, { guestConfirmationLeaseUntil: dueAt });
      await ctx.scheduler.runAfter(dueAt - now, internal.checkoutRecoveryMail.sendGuestConfirmation, { id });
      return null;
    }
    const leaseUntil = now + 10 * 60 * 1000;
    await ctx.db.patch(id, { guestConfirmationLeaseUntil: leaseUntil, guestConfirmationDueAt: undefined, guestConfirmationAttempts: (row.guestConfirmationAttempts ?? 0) + 1, guestConfirmationStartedAt: row.guestConfirmationStartedAt ?? now });
    await ctx.scheduler.runAfter(leaseUntil - now + 1000, internal.checkoutRecoveryMail.sendGuestConfirmation, { id });
    return { id, email: row.guestEmail, leaseUntil, consentAt: row.consentAt, token: await checkoutRecoveryGuestToken(row._id, row.consentAt, row.guestSessionId, row.guestEmail, checkoutRecoveryLinkSecret()), deliveryKey: `dbc-guest-basket-confirm-${id}-${row.consentAt}` };
  },
});

export const _readyGuestConfirmation = internalQuery({
  args: { id: v.id("checkout_recoveries"), email: v.string(), leaseUntil: v.number(), consentAt: v.number() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row || row.state !== "pending_confirmation" || row.accountId || row.guestEmail !== args.email || row.consentAt !== args.consentAt || row.guestConfirmationLeaseUntil !== args.leaseUntil || args.leaseUntil <= Date.now() || row.guestConfirmationSentAt || row.guestConfirmationAmbiguousAt || process.env.CHECKOUT_RECOVERY_ENABLED !== "true" || process.env.RENTAL_CHECKOUT_ENABLED !== "true" || process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS !== "vercel-direct" || (await ctx.db.query("settings").first())?.acceptingOrders === false) return false;
    if (await ctx.db.query("accounts").withIndex("by_email", (q) => q.eq("email", args.email)).first()) return false;
    return (await relatedGuestRecoveryBookings(ctx, row)).every((booking: any) => recoveryBookingState(booking) === "recoverable");
  },
});

export const _finishGuestConfirmation = internalMutation({
  args: { id: v.id("checkout_recoveries"), leaseUntil: v.number(), sent: v.boolean(), ambiguous: v.boolean() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row || row.state !== "pending_confirmation" || row.guestConfirmationLeaseUntil !== args.leaseUntil) return;
    const now = Date.now();
    if (args.sent) { await ctx.db.patch(row._id, { guestConfirmationSentAt: now, guestConfirmationLeaseUntil: undefined, guestConfirmationDueAt: undefined, guestConfirmationStartedAt: undefined }); return; }
    if (args.ambiguous) { await ctx.db.patch(row._id, { guestConfirmationAmbiguousAt: now, guestConfirmationLeaseUntil: undefined, guestConfirmationDueAt: undefined }); return; }
    await ctx.db.patch(row._id, { guestConfirmationLeaseUntil: undefined });
    if ((row.guestConfirmationAttempts ?? 0) < 3 && row.expiresAt > now + 60_000) {
      const dueAt = now + Math.min(30 * 60_000, 5 * 60_000 * 2 ** Math.max(0, (row.guestConfirmationAttempts ?? 1) - 1));
      await ctx.db.patch(row._id, { guestConfirmationDueAt: dueAt });
      await ctx.scheduler.runAfter(dueAt - now, internal.checkoutRecoveryMail.sendGuestConfirmation, { id: row._id });
    } else await stopGuestRecovery(ctx, row, now);
  },
});

export const _due = internalQuery({
  args: {},
  handler: async (ctx) => {
    if(process.env.CHECKOUT_RECOVERY_ENABLED!=="true"||!rentalCheckoutReady((await ctx.db.query("settings").first())?.acceptingOrders!==false))return [];
    return await ctx.db
      .query("checkout_recoveries")
      .withIndex("by_state_due", (q) =>
        q.eq("state", "waiting").lte("dueAt", Date.now()),
      )
      .take(100);
  },
});
export const _deferFailedClaim = internalMutation({
  args: { id: v.id("checkout_recoveries"), dueAt: v.number(), updatedAt: v.number(), leaseUntil: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id), now = Date.now();
    if (!row || row.state !== "waiting" || row.dueAt !== args.dueAt || row.updatedAt !== args.updatedAt ||
      row.leaseUntil !== args.leaseUntil || (row.leaseUntil ?? 0) > now || row.dueAt > now) return false;
    await ctx.db.patch(args.id, { dueAt: now + RECOVERY_RECHECK_DELAY_MS });
    return true;
  },
});

export const _claim = internalMutation({
  args: { id: v.id("checkout_recoveries") },
  handler: async (ctx, { id }) => {
    const r = await ctx.db.get(id),
      now = Date.now();
    if (
      !r ||
      r.state !== "waiting" ||
      r.dueAt > now ||
      (r.leaseUntil ?? 0) > now
    )
      return null;
    if (r.attempts > 0 && (!r.attemptStartedAt || r.attemptStartedAt > now || now - r.attemptStartedAt >= EMAIL_RETRY_WINDOW_MS)) {
      if (r.accountId) await ctx.db.patch(id, { state: "ambiguous", followupStage: "complete", leaseUntil: undefined });
      else await ctx.db.patch(id, { state: "ambiguous", followupStage: "complete", leaseUntil: undefined });
      return null;
    }
    if (
      r.expiresAt <= now ||
      recoveryWindowElapsed(r.lines, now) ||
      r.attempts >= 3
    ) {
      if (r.accountId) await ctx.db.patch(id, { state: "stopped", followupStage: "complete", emailFollowupConsentAt: undefined, leaseUntil: undefined });
      else await stopGuestRecovery(ctx, r, now);
      return null;
    }
    if (!r.emailFollowupConsentAt || r.followupStage === "complete") {
      if (r.accountId) await ctx.db.patch(id,{state:"sent",followupStage:"complete",emailFollowupConsentAt:undefined,leaseUntil:undefined});
      else await stopGuestRecovery(ctx, r, now);
      return null;
    }
    if (!r.followupStage) {
      const dueAt=followupDueAt(r.updatedAt,"day_one");
      await ctx.db.patch(id,{followupStage:"day_one",dueAt});
      return null;
    }
    if (process.env.CHECKOUT_RECOVERY_ENABLED !== "true" || !rentalCheckoutReady((await ctx.db.query("settings").first())?.acceptingOrders !== false)) return null;
    const account = r.accountId ? await ctx.db.get(r.accountId) : null;
    if (r.accountId && (!account || account.blockedAt != null || account.emailVerificationRequired && !account.emailVerifiedAt)) {
      await ctx.db.patch(id,{state:"stopped",leaseUntil:undefined});return null;
    }
    if (!account && (!r.guestEmail || !r.guestSessionId)) {
      await stopGuestRecovery(ctx, r, now);
      return null;
    }
    if (!account && process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS !== "vercel-direct") {
      // Move paused rows out of the bounded due batch without taking a send attempt.
      await ctx.db.patch(id, { dueAt: now + RECOVERY_RECHECK_DELAY_MS });
      return null;
    }
    if (!account && await ctx.db.query("accounts").withIndex("by_email", (q) => q.eq("email", r.guestEmail!)).first()) {
      await stopGuestRecovery(ctx, r, now);
      return null;
    }
    // Recheck permanent ownership and payment state immediately before claiming.
    const related = account ? await relatedRecoveryBookings(ctx,r,account) : await relatedGuestRecoveryBookings(ctx,r);
    if (related.some((b: any) => recoveryBookingState(b) === "stopped")) {
      if (account) await ctx.db.patch(id, { state: "stopped", followupStage: "complete", emailFollowupConsentAt: undefined, leaseUntil: undefined });
      else await stopGuestRecovery(ctx, r, now);
      return null;
    }
    if (related.some((b: any) => recoveryBookingState(b) === "waiting")) {
      await ctx.db.patch(id, { dueAt: now + RECOVERY_RECHECK_DELAY_MS });
      return null;
    }
    // Unavailable/marketing items still deserve recovery; the live quote supplies alternatives.
    if (!account && !checkoutRecoveryLinkSecret()) { await ctx.db.patch(id, { dueAt: now + 6 * 60 * 60000 }); return null; }
    const all = account
      ? await ctx.db.query("checkout_recoveries").withIndex("by_account", (q) => q.eq("accountId", account._id)).collect()
      : await ctx.db.query("checkout_recoveries").withIndex("by_guest_email", (q) => q.eq("guestEmail", r.guestEmail!)).collect();
    const recent = all.find(
      (row) => row.deliveredAt && row.deliveredAt > now - 86400000,
    );
    if (recent) {
      await ctx.db.patch(id, { dueAt: recent.deliveredAt! + 86400000 });
      return null;
    }
    const leaseUntil = now + 10 * 60000;
    await ctx.db.patch(id, { leaseUntil, dueAt:leaseUntil, attempts: r.attempts + 1, attemptStartedAt: r.attemptStartedAt ?? now, dispatchStartedAt:undefined });
    const email = account?.email ?? r.guestEmail!;
    const codeAvailable = r.followupStage === "week_one" && await recoveryCodeAvailable(ctx, email);
    const guestToken = account ? undefined : await checkoutRecoveryGuestToken(r._id, r.consentAt, r.guestSessionId!, email, checkoutRecoveryLinkSecret());
    return { id, leaseUntil, email, stage:r.followupStage, updatedAt:r.updatedAt, emailFollowupConsentAt:r.emailFollowupConsentAt, codeAvailable, guestToken };
  },
});
export const _finish = internalMutation({
  args: {
    id: v.id("checkout_recoveries"),
    leaseUntil: v.number(),
    sent: v.boolean(),
    ambiguous: v.optional(v.boolean()),
    stage: v.union(v.literal("day_one"),v.literal("week_one")),
    updatedAt: v.number(),
    emailFollowupConsentAt: v.number(),
    // Optional only for workers already in flight during a rolling deploy. The row-side equality check below still rejects a markerless finish after a new dispatch has started.
    dispatchStartedAt: v.optional(v.number()),
  },
  handler: async (ctx, a) => {
    const r = await ctx.db.get(a.id);
    if (!r || r.state !== "waiting" || r.leaseUntil !== a.leaseUntil || r.dispatchStartedAt !== a.dispatchStartedAt || r.followupStage !== a.stage || r.updatedAt !== a.updatedAt || r.emailFollowupConsentAt !== a.emailFollowupConsentAt) return;
    if (a.ambiguous) {
      await ctx.db.patch(a.id,{state:"ambiguous",followupStage:"complete",leaseUntil:undefined});
      return;
    }
    if (!a.sent) {
      await ctx.db.patch(a.id,{dueAt:Date.now()+5*60000*2**Math.max(0,r.attempts-1),leaseUntil:undefined,dispatchStartedAt:undefined});
      return;
    }
    const deliveredAt=Date.now();
    if (a.stage === "day_one") {
      await ctx.db.patch(a.id,{
        state:"waiting",
        followupStage:"week_one",
        deliveredAt,
        dueAt:followupDueAt(r.updatedAt,"week_one"),
        attempts:0,
        attemptStartedAt:undefined,
        leaseUntil:undefined,
        dispatchStartedAt:undefined,
      });
      return;
    }
    await ctx.db.patch(a.id,{state:"sent",followupStage:"complete",emailFollowupConsentAt:undefined,deliveredAt,attempts:0,attemptStartedAt:undefined,leaseUntil:undefined,dispatchStartedAt:undefined});
  },
});

/** Fence a claimed email against basket activity, payment, account changes and pause controls. */
const recoveryDispatchArgs={id:v.id("checkout_recoveries"),leaseUntil:v.number(),email:v.string(),stage:v.union(v.literal("day_one"),v.literal("week_one")),updatedAt:v.number(),emailFollowupConsentAt:v.number(),codeAvailable:v.boolean()};
async function recoveryDeliveryReady(ctx: QueryCtx | MutationCtx, a: ObjectType<typeof recoveryDispatchArgs>, now = Date.now()) {
 const r=await ctx.db.get(a.id),account=r?.accountId?await ctx.db.get(r.accountId):null;
 if(!r||r.state!=="waiting"||r.leaseUntil!==a.leaseUntil||r.followupStage!==a.stage||r.updatedAt!==a.updatedAt||r.emailFollowupConsentAt!==a.emailFollowupConsentAt||a.leaseUntil<=now||r.expiresAt<=now||recoveryWindowElapsed(r.lines,now)||!r.emailFollowupConsentAt||process.env.CHECKOUT_RECOVERY_ENABLED!=="true"||!rentalCheckoutReady((await ctx.db.query("settings").first())?.acceptingOrders!==false))return false;
 if(a.stage==="week_one" && a.codeAvailable !== await recoveryCodeAvailable(ctx,a.email))return false;
 if(account)return account.email===a.email&&account.blockedAt==null&&!(account.emailVerificationRequired&&!account.emailVerifiedAt)&&(await relatedRecoveryBookings(ctx,r,account)).every((booking:any)=>recoveryBookingState(booking)==="recoverable");
 if(r.guestEmail!==a.email||!r.guestSessionId||process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS!=="vercel-direct"||await ctx.db.query("accounts").withIndex("by_email",q=>q.eq("email",a.email)).first())return false;
 return (await relatedGuestRecoveryBookings(ctx,r)).every((booking:any)=>recoveryBookingState(booking)==="recoverable");
}
export const _ready=internalQuery({args:recoveryDispatchArgs,handler:async(ctx,a)=>recoveryDeliveryReady(ctx,a)});
/** Commit the final eligibility check before crossing the external email boundary. */
export const _beginDispatch=internalMutation({args:recoveryDispatchArgs,handler:async(ctx,a)=>{
 const now=Date.now();
 if(!await recoveryDeliveryReady(ctx,a,now))return null;
 const row=await ctx.db.get(a.id);
 if(!row||row.state!=="waiting"||row.leaseUntil!==a.leaseUntil||row.dispatchStartedAt!==undefined||row.followupStage!==a.stage||row.updatedAt!==a.updatedAt||row.emailFollowupConsentAt!==a.emailFollowupConsentAt)return null;
 await ctx.db.patch(a.id,{dispatchStartedAt:now});
 return {dispatchStartedAt:now};
}});

export const disableFollowups = mutation({
  args:{token:v.string(),id:v.string()},
  handler:async(ctx,a)=>{
    const account=await requireAccount(ctx,a.token),id=ctx.db.normalizeId("checkout_recoveries",a.id),row=id?await ctx.db.get(id):null;
    if(!row||row.accountId!==account._id)return false;
    if(row.followupStage==="complete"&&!row.emailFollowupConsentAt)return true;
    await ctx.db.patch(row._id,{state:"sent",followupStage:"complete",emailFollowupConsentAt:undefined,leaseUntil:undefined});
    return true;
  },
});
