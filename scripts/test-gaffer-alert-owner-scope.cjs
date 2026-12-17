const assert=require('node:assert/strict');
const {load,db,put,tables}=require('./lib/rentalTestHarness.cjs');
const chat=load('convex/chat.ts');
const scheduled=[];
const ctx={db,scheduler:{runAfter:async(...args)=>{scheduled.push(args);return put('_scheduled_functions',{state:{kind:'failed'}})._id;}}};
const now=Date.now();
async function recoverAlerts() {
  const start = scheduled.length;
  await chat.recoverGafferAlerts.handler(ctx, {});
  for (const [, fn, args] of scheduled.slice(start)) {
    if (fn === "chat.recoverGafferAlertJob") await chat.recoverGafferAlertJob.handler(ctx, args);
  }
}
const notifications=()=>tables.get('admin_notifications')??[];

async function fixture(reason,recover){
 const account=put('accounts',{email:`alert-${reason}-${recover}@example.invalid`});
 const booking=put('bookings',{accountId:account._id,guestEmail:account.email});
 put('chat_threads',{accountId:account._id,bookingId:booking._id,gafferGeneration:0,updatedAt:now-600000});
 const renter=put('messages',{accountId:account._id,bookingId:booking._id,sender:'renter',text:'Question',at:now-700000});
 const bot=put('messages',{accountId:account._id,bookingId:booking._id,sender:'bot',text:'Answer',at:now-650000});
 const scheduledId=put('_scheduled_functions',{state:{kind:'failed'}})._id;
 const job=put('gaffer_alert_jobs',{accountId:account._id,bookingId:booking._id,renterMessageId:renter._id,botMessageId:bot._id,generation:0,dueAt:now-1000,checkAt:now-1,attempts:3,state:'pending',scheduledId});
 if(reason==='blocked')await db.patch(account._id,{blockedAt:now});
 if(reason==='reassigned'){const other=put('accounts',{email:`other-${recover}@example.invalid`});await db.patch(booking._id,{accountId:other._id,guestEmail:other.email});}
 if(reason==='missing-renter')await db.delete(renter._id);
 const before=notifications().length;
 if(recover)await recoverAlerts();else await chat.delayedGafferInquiry.handler(ctx,{id:job._id});
 return {job,created:notifications().slice(before)};
}

(async()=>{
 for(const reason of ['blocked','reassigned','missing-renter'])for(const recover of [false,true]){
  const {job,created}=await fixture(reason,recover);
  assert.equal(job.state,'skipped',`${reason} invalidates ${recover?'watchdog':'scheduled'} delivery`);
  assert.equal(created.some(row=>row.eventKey===`gaffer-handled:${job.botMessageId}`||row.eventKey===`gaffer-alert-failure:${job._id}`),false);
 }
 const valid=await fixture('valid',false);
 assert.equal(valid.job.state,'notified');
 assert.equal(valid.created.filter(row=>row.eventKey===`gaffer-handled:${valid.job.botMessageId}`).length,1);
 await chat.delayedGafferInquiry.handler(ctx,{id:valid.job._id});
 assert.equal(notifications().filter(row=>row.eventKey===`gaffer-handled:${valid.job.botMessageId}`).length,1,'Replay cannot duplicate the alert');
 console.log('PASS Gaffer alert owner scope: blocked, reassigned and deleted source messages suppress both scheduled delivery and recovery; valid and replay controls pass.');
})().catch(error=>{console.error(error);process.exitCode=1});
