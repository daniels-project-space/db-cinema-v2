"use node";
import webpush from "web-push";
import { randomUUID, createHash } from "node:crypto";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { validatePushSubscription } from "./lib/adminPush";
import { renterPushKeys } from "./lib/renterPush";
import { permanentPushProviderFailure } from "../shared/pushDeliveryFailure";
export const deliver=internalAction({args:{deliveryId:v.id("renter_push_deliveries")},handler:async(ctx,{deliveryId})=>{
  const claimId=randomUUID();const data=await ctx.runMutation(internal.renterNotifications.claim,{deliveryId,claimId});if(!data)return;
  let sent=false,expired=false,permanent=false,error:string|undefined;
  try{const s=data.subscription,n=data.notification,keys=renterPushKeys();validatePushSubscription(s.endpoint,s.p256dh,s.auth);
    if(!keys.publicKey||!keys.privateKey)throw Error("Push configuration missing");
    const url=n.bookingId?`/account?rental=${encodeURIComponent(n.bookingId)}#chat`:"/account?conversation=general#chat";
    const notice=n.notice??(n.kind==="messages"?"chat_message":"rental_update");
    const group=notice==="chat_message"||notice==="support_reply"?"chat":notice.startsWith("verification_")?"verification":`event:${n._id}`;
    const tag=`dbc-renter-${createHash("sha256").update(JSON.stringify([n.accountId,n.bookingId??null,group])).digest("base64url").slice(0,32)}`;
    await webpush.sendNotification({endpoint:s.endpoint,keys:{p256dh:s.p256dh,auth:s.auth}},JSON.stringify({notice,url,tag}),
      {vapidDetails:{subject:"https://dbcinemarentals.com",publicKey:keys.publicKey,privateKey:keys.privateKey},TTL:300,timeout:10000,urgency:"high",topic:tag.slice("dbc-renter-".length)});sent=true;
  }catch(e:any){expired=[404,410].includes(e.statusCode);permanent=permanentPushProviderFailure(e.statusCode);error=expired?"Subscription expired":`Push delivery failed${e.statusCode?` (${e.statusCode})`:""}`;}
  await ctx.runMutation(internal.renterNotifications.finish,{deliveryId,claimId,sent,expired,permanent,error});
}});
export const retryDue=internalAction({args:{},handler:async(ctx)=>{for(const deliveryId of await ctx.runQuery(internal.renterNotifications.due,{}))await ctx.scheduler.runAfter(0,internal.renterPushDelivery.deliver,{deliveryId});}});
