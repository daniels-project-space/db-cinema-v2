const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const admin = load('convex/adminNotifications.ts');
const manager = load('convex/managerNotifications.ts');
const telegram = load('convex/ownerTelegram.ts');
const ctx = { db, scheduler:{runAfter:async()=>{}} };
const previousAdmin = process.env.ADMIN_TOKEN;
process.env.ADMIN_TOKEN = 'synthetic-admin';
(async () => { try {
  const oldOwner = put('accounts',{email:'old@example.invalid'}), newOwner = put('accounts',{email:'new@example.invalid'});
  const booking = put('bookings',{accountId:newOwner._id,status:'confirmed'});
  const now = Date.now();
  const subscription = put('admin_push_subscriptions',{deviceId:'synthetic-device',endpoint:'fixture',p256dh:'fixture',auth:'fixture',enabled:true,updatedAt:now});
  for (const kind of ['gaffer_resumed','gaffer_alert_failure']) {
    const alert = put('admin_notifications',{eventKey:`${kind}-synthetic`,kind,accountId:oldOwner._id,bookingId:booking._id,title:'Conversation update',body:'Private conversation details',createdAt:now,read:false,managerStatus:'queued',managerAttempts:0,managerDueAt:now,telegramStatus:'queued',telegramAttempts:0,telegramDueAt:now});
    const delivery = put('admin_push_deliveries',{notificationId:alert._id,subscriptionId:subscription._id,subscriptionUpdatedAt:now,status:'queued',attempts:0,nextAttemptAt:now,updatedAt:now});
    assert.equal(await admin.claim.handler(ctx,{deliveryId:delivery._id,claimId:'synthetic-claim'}),null);
    assert.equal(delivery.status,'permanent_failure',`${kind} must not send a stale push link`);
    assert.equal(await manager.claim.handler(ctx,{notificationId:alert._id}),null);
    assert.equal(alert.managerStatus,'review',`${kind} must not send stale Manager payload`);
    // Exercise direct Telegram independently of the Manager-primary route.
    await db.patch(alert._id,{managerStatus:undefined});
    assert.equal(await telegram.claim.handler(ctx,{notificationId:alert._id}),null);
    assert.equal(alert.telegramStatus,'review',`${kind} must not send stale Telegram payload`);
    const shown = (await admin.latest.handler(ctx,{token:'synthetic-admin'})).find(row=>row._id===alert._id);
    assert.equal(shown.ownershipChanged,true);
    assert.equal(shown.accountId,undefined);
    assert.equal(shown.bookingId,undefined);
  }
  console.log('Owner chat alerts: transferred rental routing fails closed in push, Manager, Telegram and admin feed.');
} finally { previousAdmin===undefined ? delete process.env.ADMIN_TOKEN : process.env.ADMIN_TOKEN=previousAdmin; } })().catch(error=>{console.error(error);process.exitCode=1;});
