import { v } from "convex/values";
import { handoverReceiptTotals } from "../shared/handoverReceipts";
import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { RENTAL_CHAT_REMINDER_GRACE_MS as GRACE_MS, rentalReminderHandover, rentalChatReminderKey as digest, rentalChatReminderPlan, timedReminderMatchesHandover, unsentReminderLines } from "../shared/rentalChatReminders";
import { renterRentalActionReadyWithSource } from "./lib/renterRentalActionGate";
import { bookingVerificationProvenance, hasValidPaidConfirmationTimestamp } from "../shared/renterRentalActionGate";
import { postRentalMessage } from "./lib/rentalChat";
import type { Id } from "./_generated/dataModel";
import { enqueueRentalReminderPlan } from "./lib/rentalReminderPlanQueue";
import { queueOwnerNotification } from "./lib/adminPush";
import { accountForRental, hasVerifiedRentalEmail } from "./lib/rentalAccount";
import { bookingStockLines, STOCK_DAY } from "../shared/rentalWindow";
import { displayListingTitle } from "../shared/verifiedRentalCopy";
import { verificationCoversPickups, verificationValidUntil } from "../shared/verificationPickupValidity";
import { verificationPickupInstants } from "../shared/rentalWindow";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

function pickupReminderBooking(booking:any,event:any){
  if(!event || !Array.isArray(booking?.lineItems))return null;
  const lineItems=booking.lineItems.filter((line:any)=>{
    const instant=verificationPickupInstants({lineItems:[line],pickupTime:booking.pickupTime})?.[0];
    return instant===event.eventAt;
  });
  return lineItems.length?{...booking,lineItems}:null;
}

export function reminderDeadline(row:any){
  return (row.kind==="pickup"||row.kind==="return") && Number.isSafeInteger(row.lateReadyAt)
    ? Math.min(row.dueAt+3600000,row.lateReadyAt+GRACE_MS)
    : row.dueAt+GRACE_MS;
}

async function verificationPreventedPickup(ctx:any,row:any){
  const booking=await ctx.db.get(row.bookingId);
  if(!(row.kind==="pickup"&&["confirmed","active"].includes(booking?.status)&&hasValidPaidConfirmationTimestamp(booking)&&!booking.cancellationDecision&&!booking.returnDecision&&!booking.returnedAt&&booking.checkoutLocalStockStatus!=="capacity_conflict"&&booking.checkoutLocalStockStatus!=="unknown"))return false;
  for(const event of rentalChatReminderPlan(booking))if(event.kind==="pickup"&&event.dueAt===row.dueAt&&await digest(event.key)===row.key){
    const scoped=pickupReminderBooking(booking,event);
    return !scoped||(verificationValidUntil(scoped)??0)<=Date.now()||!verificationCoversPickups(scoped)||!await renterRentalActionReadyWithSource(ctx,scoped);
  }
  return false;
}

async function rearmReminder(ctx:any,row:any,now:number){
  if(!row||row.state!=="suppressed"||row.dueAt>now)return;
  const lateVerification=row.kind==="pickup"&&row.verificationSuppressed===true&&now<row.dueAt+3600000;
  const lateReturn=row.kind==="return"&&now<row.dueAt+3600000;
  if(now>row.dueAt+GRACE_MS&&!lateVerification&&!lateReturn||!await reminderContext(ctx,row))return;
  await ctx.db.patch(row._id,{state:"scheduled",finishedAt:undefined,recoverAt:now,attempts:0,verificationSuppressed:undefined,...((lateVerification||lateReturn)&&now>row.dueAt+GRACE_MS?{lateReadyAt:now}:{})});
  await ctx.scheduler.runAfter(0,(internal as any).rentalChatReminders.deliver,{reminderId:row._id});
  await ctx.scheduler.runAfter(1000,(internal as any).rentalChatReminders.recover,{});
}

export function reminderScheduleEligible(booking: any) {
  return !!booking && ["confirmed", "active"].includes(booking.status) && hasValidPaidConfirmationTimestamp(booking) &&
    !!bookingVerificationProvenance(booking) && !booking.cancellationDecision && !booking.returnDecision && !booking.returnedAt &&
    !booking.noHandoverClosureFence;
}

/** A missing record is a question for the team, never evidence of custody. */
export async function missingPickupRecordCurrent(ctx: any, booking: any, pickupAt: number, now = Date.now()) {
  if (!reminderScheduleEligible(booking) || (booking.status === "confirmed" && booking.pickedUpAt != null) ||
      !Number.isSafeInteger(pickupAt) || now < pickupAt + 60_000) return false;
  const event = rentalChatReminderPlan(booking).find(item => item.kind === "pickup" && item.eventAt === pickupAt);
  const scoped = pickupReminderBooking(booking, event);
  if (!event || !scoped || !event.lines.some(line => {
    try { const returned = JSON.parse(line)[4]; return Number.isSafeInteger(returned) && now < returned; }
    catch { return false; }
  })) return false;
  const receipts = await ctx.db.query("rental_handover_receipts").withIndex("by_booking", (q: any) => q.eq("bookingId", booking._id)).take(501);
  if (receipts.length > 500) return false;
  if (booking.status === "confirmed" && receipts.length) return false;
  if (booking.status === "active") {
    if (!booking.pickedUpAt || !receipts.length || event.lineInstances.some(item => !item.lineInstanceId)) return false;
    try {
      const totals = handoverReceiptTotals(booking.lineItems, receipts, booking);
      if (!event.lineInstances.some(item => {
        const [, , quantity, , returned] = JSON.parse(item.line);
        return Number.isSafeInteger(returned) && now < returned && (totals[item.lineInstanceId!] ?? 0) < quantity;
      })) return false;
    } catch { return false; }
  }
  return (verificationValidUntil(scoped) ?? 0) > now && verificationCoversPickups(scoped) &&
    await renterRentalActionReadyWithSource(ctx, scoped);
}

export const checkMissingPickupRecord = internalMutation({args:{bookingId:v.id("bookings"),pickupAt:v.number(),reminderId:v.id("rental_chat_reminders")},handler:async(ctx,{bookingId,pickupAt,reminderId})=>{
  const booking = await ctx.db.get(bookingId);
  const row=await ctx.db.get(reminderId);
  if(!row||row.bookingId!==bookingId||row.kind!=="pickup"||row.dueAt!==pickupAt-3600000||row.pickupAlertRecoverAt==null)return;
  if (!await missingPickupRecordCurrent(ctx, booking, pickupAt)) {
    const now=Date.now();
    const event=booking&&rentalChatReminderPlan(booking).find(item=>item.kind==="pickup"&&item.eventAt===pickupAt);
    const open=reminderScheduleEligible(booking)&&event?.lines.some(line=>{try {const end=JSON.parse(line)[4];return Number.isSafeInteger(end)&&now<end;}catch{return false;}});
    await ctx.db.patch(row._id,{pickupAlertRecoverAt:open?now+15*60_000:undefined});
    return;
  }
  await queueOwnerNotification(ctx,{eventKey:`missing-pickup-record:${bookingId}:${pickupAt}`,kind:"reminder_failure",bookingId,
    title:"Pickup not recorded",body:"Check whether the equipment was handed over, then record the items in the rental controls."});
  await ctx.db.patch(row._id,{pickupAlertRecoverAt:undefined});
}});

export async function incompleteReminderScheduleKey(booking: any, now = Date.now()) {
  if (!reminderScheduleEligible(booking)) return null;
  const currentLines = Array.isArray(booking.lineItems) ? bookingStockLines<any>(booking).filter(line => !Number.isSafeInteger(line.end) || line.end + 2 * STOCK_DAY >= now) : [];
  const incompleteLines = currentLines.filter(line => rentalChatReminderPlan({lineItems:[line]}).length !== 3);
  if (!incompleteLines.length) return null;
  const fingerprint = await digest(JSON.stringify(incompleteLines.map(line => [
    line.listingId ?? null, line.qty ?? null, line.start ?? null, line.end ?? null, line.pickupTime ?? null, line.returnTime ?? null,
  ]).sort()));
  return `rental-chat-reminder-incomplete:${booking._id}:${fingerprint}`;
}

export async function scheduleRentalChatReminders(ctx: any, booking: any, now = Date.now()) {
  if (!reminderScheduleEligible(booking)) return;
  const events = rentalChatReminderPlan(booking);
  const missingScheduleKey = await incompleteReminderScheduleKey(booking, now);
  if (missingScheduleKey) {
    await queueOwnerNotification(ctx,{eventKey:missingScheduleKey,kind:"reminder_failure",bookingId:booking._id,title:"Rental reminders need details",body:"Check the item details and pickup and return times to schedule all reminders."});
  }
  for (const event of events) {
    const approvalAt=Math.max(booking.idVerifiedAt??0,booking.paidConfirmedAt??0);
    const latePickup=event.kind==="pickup"&&event.dueAt<now-GRACE_MS&&now<event.eventAt&&Number.isSafeInteger(approvalAt)&&approvalAt>event.dueAt+GRACE_MS&&approvalAt<=now;
    const lateReturn=event.kind==="return"&&booking.status==="active"&&Number.isSafeInteger(booking.pickedUpAt)&&booking.pickedUpAt>0&&booking.pickedUpAt<=now&&event.dueAt<now-GRACE_MS&&now<event.eventAt;
    const recoverVerification=event.kind==="pickup"&&now<event.eventAt;
    const key = await digest(event.key);
    const existing = await ctx.db.query("rental_chat_reminders").withIndex("by_booking_key",(query:any)=>query.eq("bookingId",booking._id).eq("key",key)).first();
    const needsPickupAlert=event.kind === "pickup" && (booking.status === "confirmed" || booking.status === "active") &&
      event.lines.some(line=>{try {const end=JSON.parse(line)[4];return Number.isSafeInteger(end)&&now<end;}catch{return false;}});
    if (existing) {
      if (needsPickupAlert && !existing.pickupAlertScheduledAt) {
        await ctx.db.patch(existing._id,{pickupAlertScheduledAt:now,pickupAlertRecoverAt:Math.max(now,event.eventAt+60_000)});
        await ctx.scheduler.runAfter(Math.max(0,event.eventAt+60_000-now),(internal as any).rentalChatReminders.checkMissingPickupRecord,{bookingId:booking._id,pickupAt:event.eventAt,reminderId:existing._id});
      }
      // Replanning after a later approval or booking update can make the
      // check actionable after the original retry window has ended.
      if(needsPickupAlert && existing.pickupAlertScheduledAt && now>=event.eventAt+60_000 &&
         await missingPickupRecordCurrent(ctx,booking,event.eventAt,now))
        await queueOwnerNotification(ctx,{eventKey:`missing-pickup-record:${booking._id}:${event.eventAt}`,kind:"reminder_failure",bookingId:booking._id,
          title:"Pickup not recorded",body:"Check whether the equipment was handed over, then record the items in the rental controls."});
      if (event.dueAt < now - GRACE_MS&&!latePickup&&!lateReturn&&!recoverVerification) continue;
      if (existing.state === "sent" && existing.messageId) {
        const message = await ctx.db.get(existing.messageId);
        if (message?.sender === "system" && message.bookingId === booking._id && message.meta?.kind === "rental_chat_reminder" &&
            message.meta.reminderKind === event.kind) {
          const withinGrace = now <= event.dueAt + GRACE_MS && (event.kind === "halfway" || now < event.eventAt);
          const handoverChanged = event.kind !== "halfway" && now < event.eventAt &&
            !timedReminderMatchesHandover(event.kind, message, booking);
          const owner = withinGrace ? await accountForRental(ctx, booking) : null;
          const previousForOwner = owner && owner._id !== message.accountId
            ? await ctx.db.query("messages").withIndex("by_booking_sender_kind_at", (q: any) =>
              q.eq("bookingId", booking._id).eq("sender", "system").eq("meta.kind", "rental_chat_reminder"))
              .filter((q: any) => q.and(q.eq(q.field("accountId"), owner._id), q.eq(q.field("meta.reminderKey"), key)))
              .first()
            : null;
          const ownerChanged = !!owner && owner._id !== message.accountId && !previousForOwner;
          if ((handoverChanged || ownerChanged) && await reminderContext(ctx, existing)) {
            await ctx.db.patch(existing._id, { state: "scheduled", messageId: undefined, finishedAt: undefined, attempts: 0,
              recoverAt: Math.max(now, event.dueAt), lateReadyAt: now > event.dueAt + GRACE_MS ? now : undefined });
            const delay = Math.max(0, event.dueAt - now);
            await ctx.scheduler.runAfter(delay, (internal as any).rentalChatReminders.deliver, { reminderId: existing._id });
            await ctx.scheduler.runAfter(delay + 1000, (internal as any).rentalChatReminders.recover, {});
            continue;
          }
        }
      }
      if((latePickup||lateReturn)&&existing.state==="scheduled"&&existing.lateReadyAt==null){
        await ctx.db.patch(existing._id,{lateReadyAt:now,recoverAt:now});
        await ctx.scheduler.runAfter(0,(internal as any).rentalChatReminders.deliver,{reminderId:existing._id});
        await ctx.scheduler.runAfter(1000,(internal as any).rentalChatReminders.recover,{});
      }
      await rearmReminder(ctx,existing,now);
      continue;
    }
    if(event.dueAt<now-GRACE_MS&&!latePickup&&!lateReturn){
      if(needsPickupAlert){
        const reminderId=await ctx.db.insert("rental_chat_reminders",{bookingId:booking._id,key,kind:event.kind,dueAt:event.dueAt,createdAt:now,state:"suppressed",finishedAt:now,pickupAlertScheduledAt:now,pickupAlertRecoverAt:Math.max(now,event.eventAt+60_000)});
        await ctx.scheduler.runAfter(Math.max(0,event.eventAt+60_000-now),(internal as any).rentalChatReminders.checkMissingPickupRecord,{bookingId:booking._id,pickupAt:event.eventAt,reminderId});
      }
      continue;
    }
    const reminderId = await ctx.db.insert("rental_chat_reminders",{bookingId:booking._id,key,kind:event.kind,dueAt:event.dueAt,recoverAt:Math.max(event.dueAt,now),attempts:0,createdAt:now,state:"scheduled",...(latePickup||lateReturn?{lateReadyAt:now}:{}),...(needsPickupAlert?{pickupAlertScheduledAt:now,pickupAlertRecoverAt:Math.max(now,event.eventAt+60_000)}:{})});
    await ctx.scheduler.runAfter(Math.max(0,event.dueAt-now),(internal as any).rentalChatReminders.deliver,{reminderId});
    await ctx.scheduler.runAfter(Math.max(0,event.dueAt-now+1000),(internal as any).rentalChatReminders.recover,{});
    if(needsPickupAlert)await ctx.scheduler.runAfter(Math.max(0,event.eventAt+60_000-now),(internal as any).rentalChatReminders.checkMissingPickupRecord,{bookingId:booking._id,pickupAt:event.eventAt,reminderId});
  }
}

export const scheduleBooking=internalMutation({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
  const booking=await ctx.db.get(bookingId);
  if(booking)await scheduleRentalChatReminders(ctx,booking);
}});

export const executePlan=internalMutation({args:{planId:v.id("rental_chat_reminder_plans")},handler:async(ctx,{planId})=>{
  const plan=await ctx.db.get(planId);if(!plan||(plan.state!=="pending"&&plan.state!=="failed"))return;
  const booking=await ctx.db.get(plan.bookingId);if(booking)await scheduleRentalChatReminders(ctx,booking);
  await ctx.db.patch(planId,{state:"done",finishedAt:Date.now()});
}});

export const reportFailure=internalMutation({args:{planId:v.optional(v.id("rental_chat_reminder_plans")),bookingId:v.optional(v.id("bookings")),eventKey:v.optional(v.string())},handler:async(ctx,{planId,bookingId,eventKey})=>{
  const plan=planId?await ctx.db.get(planId):null;
  if(planId&&(!plan||plan.state!=="failed"))return;
  const targetBookingId=plan?.bookingId??bookingId;
  const key=planId?`rental-chat-reminder-plan-failed:${planId}`:eventKey;
  if(!targetBookingId||!key)return;
  if(!reminderScheduleEligible(await ctx.db.get(targetBookingId)))return;
  await queueOwnerNotification(ctx,{eventKey:key,kind:"reminder_failure",bookingId:targetBookingId,title:"Rental reminder needs attention",body:"A scheduled rental chat reminder could not be prepared or sent. Check the rental conversation."});
}});
async function alertReminderFailure(ctx:any,row:any){
  const name = row.kind === "pickup" ? "Pickup reminder" : row.kind === "return" ? "Return reminder" : row.kind === "halfway" ? "Mid-rental check-in" : "Rental reminder";
  await queueOwnerNotification(ctx,{eventKey:`rental-chat-reminder-failed:${row._id}`,kind:"reminder_failure",bookingId:row.bookingId,title:`${name} needs attention`,body:"The scheduled chat message could not be sent. Check the rental conversation."});
}

export async function reminderContext(ctx:any,row:any){
  const booking:any=await ctx.db.get(row.bookingId);
  const events=booking?rentalChatReminderPlan(booking):[];
  let event:ReturnType<typeof rentalChatReminderPlan>[number]|undefined;
  for(const candidate of events) if(candidate.kind===row.kind&&candidate.dueAt===row.dueAt&&await digest(candidate.key)===row.key){event=candidate;break;}
  const pickedUp=Number.isSafeInteger(booking?.pickedUpAt)&&booking.pickedUpAt>0&&booking.pickedUpAt<=Date.now();
  const receipts=(row.kind==="pickup"||row.kind==="return")&&event?await ctx.db.query("rental_handover_receipts").withIndex("by_booking",(query:any)=>query.eq("bookingId",row.bookingId)).take(501):[];
  if(receipts.length>500)throw Error("Handover history needs review.");
  if(event&&receipts.length){
    const totals=handoverReceiptTotals(booking.lineItems,receipts,booking);
    const remaining=event.lineInstances.flatMap(instance=>{
      const [listing,title,quantity,pickup,returned]=JSON.parse(instance.line);
      const handed=instance.lineInstanceId?totals[instance.lineInstanceId]??0:0;
      const reminderQuantity=row.kind==="pickup"?quantity-handed:handed;
      return reminderQuantity>0?[JSON.stringify([listing,title,reminderQuantity,pickup,returned])]:[];
    });
    if(!remaining.length)return null;
    event={...event,lines:remaining};
  }
  const scopedBooking=row.kind==="pickup"?pickupReminderBooking(booking,event):booking;
  const pickupVerificationReady=row.kind!=="pickup" || !!scopedBooking&&(verificationValidUntil(scopedBooking)??0)>Date.now()&&verificationCoversPickups(scopedBooking);
  const valid=!!event&&pickupVerificationReady&&await renterRentalActionReadyWithSource(ctx,scopedBooking)&&!booking.cancellationDecision&&!booking.returnDecision&&!booking.returnedAt&&
    (row.kind==="pickup"?(booking.status==="confirmed"||booking.status==="active"&&pickedUp&&(receipts.length>0||booking.pickedUpAt<event.eventAt)):booking.status==="active"&&pickedUp);
  if(!valid)return null;
  const account=await accountForRental(ctx,booking);
  if(!account)throw Error("Reminder owner could not be resolved safely.");
  if(account.blockedAt||!hasVerifiedRentalEmail(account)||!Number.isSafeInteger(account.emailVerifiedAt))return null;
  if(event&&(row.kind==="pickup"||row.kind==="return")){
    const previous=await ctx.db.query("rental_chat_reminders").withIndex("by_booking_kind_state",(query:any)=>query.eq("bookingId",row.bookingId).eq("kind",row.kind).eq("state","sent")).take(501);
    if(previous.length>500)throw Error("Reminder history needs review.");
    const sentLines:string[]=[];
    for(const sent of previous){
      if(sent._id===row._id)continue;
      if(sent.dueAt!==row.dueAt||!sent.messageId)continue;
      const message=await ctx.db.get(sent.messageId);
      if(message?.accountId===account._id&&message.meta?.kind==="rental_chat_reminder"&&message.meta.reminderKind===row.kind&&Array.isArray(message.meta.reminderLines)&&
        timedReminderMatchesHandover(row.kind,message,booking))sentLines.push(...message.meta.reminderLines);
    }
    const remaining=unsentReminderLines(row.kind,event.lines,sentLines);
    if(!remaining.length)return null;
    event={...event,lines:remaining};
  }
  if(row.kind==="halfway"){
    const previous = await ctx.db.query("rental_chat_reminders")
      .withIndex("by_booking_kind_state", (query: any) => query.eq("bookingId", row.bookingId).eq("kind", "halfway").eq("state", "sent"))
      .take(501);
    if (previous.length > 500) throw Error("Reminder history needs review.");
    for (const sent of previous) {
      if (sent._id === row._id || !sent.messageId) continue;
      const message = await ctx.db.get(sent.messageId);
      if (message?.accountId === account._id && message.meta?.kind === "rental_chat_reminder" && message.meta.reminderKind === "halfway") return null;
    }
  }
  return {booking,account,event:event!};
}
export const rearmCorrectedPickup = internalMutation({args:{bookingId:v.id("bookings")},handler:async(ctx,{bookingId})=>{
  const booking=await ctx.db.get(bookingId);
  if(booking)await scheduleRentalChatReminders(ctx,booking);
}});
async function deliverReminder(ctx:any,reminderId:Id<"rental_chat_reminders">){
  const row=await ctx.db.get(reminderId),now=Date.now();
  if(!row||row.state!=="scheduled"||now<row.dueAt) return;
  const context=await reminderContext(ctx,row);
  if(!context){
    const verificationSuppressed=await verificationPreventedPickup(ctx,row);
    await ctx.db.patch(row._id,{state:"suppressed",finishedAt:now,verificationSuppressed});return;
  }
  if(now>reminderDeadline(row)||(row.kind==="pickup"||row.kind==="return")&&row.lateReadyAt!=null&&now>=row.dueAt+3600000){
    await ctx.db.patch(row._id,{state:"failed",finishedAt:now});
    await alertReminderFailure(ctx,row);
    return;
  }
  const {booking,account,event}=context;
  const items=event.lines.map(line=>{const [,title,qty]=JSON.parse(line);return `${qty}× ${displayListingTitle(title) || "Rental item"}`;}).join(", ");
  const time=new Intl.DateTimeFormat("en-GB",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/London",hourCycle:"h23"}).format(new Date(event.eventAt));
  const date=new Intl.DateTimeFormat("en-GB",{weekday:"short",day:"numeric",month:"short",year:"numeric",timeZone:"Europe/London"}).format(new Date(event.eventAt));
  const handover=event.kind==="halfway"?undefined:rentalReminderHandover(event.kind,booking);
  const returnAction=handover==="courier collection"?"collection":"return";
  const text=event.kind==="pickup"?`Scheduled ${handover}: ${time} London time. Items: ${items}. Date: ${date}. Please confirm your ${handover} plans. If plans change, message us now.`:event.kind==="return"?`${returnAction==="collection"?"Courier collection":"Return"}: ${time} London time. Items: ${items}. Date: ${date}. Please confirm your ${returnAction} plans and message us as soon as possible if anything changes.`: `Any issues with the gear so far? Reply here if you need help.`;
  const messageId=await postRentalMessage(ctx,{accountId:account._id,bookingId:booking._id,sender:"system",text,meta:{kind:"rental_chat_reminder",reminderKind:row.kind,reminderDueAt:row.dueAt,reminderKey:row.key,reminderLines:event.lines.slice().sort(),...(handover?{reminderHandover:handover}:{})}});
  await ctx.db.patch(row._id,{state:"sent",finishedAt:now,messageId});
}
export const deliver = internalMutation({args:{reminderId:v.id("rental_chat_reminders")},handler:async(ctx,{reminderId})=>{
  return await deliverReminder(ctx,reminderId);
}});

export const expireOverdue = internalMutation({args:{reminderId:v.id("rental_chat_reminders")},handler:async(ctx,{reminderId})=>{
  const row=await ctx.db.get(reminderId),now=Date.now();
  if(!row||row.state!=="scheduled"||now<=reminderDeadline(row))return;
  let eligible:boolean;
  try{eligible=!!await reminderContext(ctx,row);}catch{eligible=true;}
  await ctx.db.patch(row._id,{state:eligible?"failed":"suppressed",finishedAt:now,...(!eligible?{verificationSuppressed:await verificationPreventedPickup(ctx,row)}:{})});
  if(eligible)await alertReminderFailure(ctx,row);
}});

export const backfill = internalMutation({args:{},handler:async(ctx)=>{
    if (!backgroundJobsEnabled()) return;
  let migration=await ctx.db.query("rental_chat_reminder_migrations").withIndex("by_key",query=>query.eq("key","pickup-alert-v1")).first();
  if(!migration){const id=await ctx.db.insert("rental_chat_reminder_migrations",{key:"pickup-alert-v1",status:"confirmed",cursor:null});migration=await ctx.db.get(id);}
  if(!migration||migration.status==="complete")return;
  const {status,cursor}=migration;
  const page=await ctx.db.query("bookings").withIndex("by_status",query=>query.eq("status",status)).paginate({numItems:50,cursor});
  for(const booking of page.page)await enqueueRentalReminderPlan(ctx,booking._id,false);
  if(page.page.length)await ctx.scheduler.runAfter(0,(internal as any).rentalChatReminders.recover,{});
  const nextStatus=page.isDone?(status==="confirmed"?"active":"complete"):status;
  await ctx.db.patch(migration._id,{status:nextStatus,cursor:page.isDone?null:page.continueCursor});
  if(nextStatus!=="complete")await ctx.scheduler.runAfter(0,(internal as any).rentalChatReminders.backfill,{});
}});

export const recover = internalMutation({args:{},handler:async(ctx)=>{
    if (!backgroundJobsEnabled()) return;
  const now=Date.now(),rows=await ctx.db.query("rental_chat_reminders").withIndex("by_state_recover",query=>query.eq("state","scheduled").lte("recoverAt",now)).take(50);
  const pickups=await ctx.db.query("rental_chat_reminders").withIndex("by_pickup_alert_recover",query=>query.gt("pickupAlertRecoverAt",0).lte("pickupAlertRecoverAt",now)).take(50);
  for(const row of pickups){
    await ctx.db.patch(row._id,{pickupAlertRecoverAt:now+120_000});
    await ctx.scheduler.runAfter(0,(internal as any).rentalChatReminders.checkMissingPickupRecord,{bookingId:row.bookingId,pickupAt:row.dueAt+3600000,reminderId:row._id});
  }
  for(const row of rows){
    const attempts=(row.attempts??0)+1;
    const delay=now>reminderDeadline(row)?Math.min(3600000,30000*2**Math.min(7,Math.max(0,attempts-1))):30000;
    await ctx.db.patch(row._id,{attempts,recoverAt:now+delay});
    await ctx.scheduler.runAfter(0,now>reminderDeadline(row)?(internal as any).rentalChatReminders.expireOverdue:(internal as any).rentalChatReminders.deliver,{reminderId:row._id});
  }
  const plans=await ctx.db.query("rental_chat_reminder_plans").withIndex("by_state_recover",query=>query.eq("state","pending").lte("recoverAt",now)).take(50);
  for(const plan of plans){
    if(plan.attempts>=3){await ctx.db.patch(plan._id,{state:"failed",finishedAt:now});await ctx.scheduler.runAfter(0,(internal as any).rentalChatReminders.reportFailure,{planId:plan._id});}
    else{await ctx.db.patch(plan._id,{attempts:plan.attempts+1,recoverAt:now+30000});await ctx.scheduler.runAfter(0,(internal as any).rentalChatReminders.executePlan,{planId:plan._id});}
  }
  if(rows.length===50||plans.length===50||pickups.length===50)await ctx.scheduler.runAfter(0,(internal as any).rentalChatReminders.recover,{});
  if(rows.length||plans.length)await ctx.scheduler.runAfter(30000,(internal as any).rentalChatReminders.recover,{});
}});

export const purgeMetadata = internalMutation({args:{},handler:async(ctx)=>{
    if (!backgroundJobsEnabled()) return;
  const now=Date.now(),cutoff=now-90*86400000;
  for(const state of ["sent","suppressed","failed"] as const){
    const rows=await ctx.db.query("rental_chat_reminders").withIndex("by_state_finished",query=>query.eq("state",state).lte("finishedAt",cutoff)).take(100);
    for(const row of rows){
      if(row.pickupAlertRecoverAt!=null){await ctx.db.patch(row._id,{finishedAt:now});continue;}
      if(row.kind==="halfway"&&state==="sent"){
        const booking=await ctx.db.get(row.bookingId);
        if(booking&&!booking.returnedAt&&booking.status!=="cancelled"){await ctx.db.patch(row._id,{finishedAt:now});continue;}
      }
      await ctx.db.delete(row._id);
    }
  }
  for(const state of ["done","failed"] as const){
    const rows=await ctx.db.query("rental_chat_reminder_plans").withIndex("by_state_finished",query=>query.eq("state",state).lte("finishedAt",cutoff)).take(100);
    for(const row of rows)await ctx.db.delete(row._id);
  }
}});
