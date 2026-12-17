const assert=require('node:assert/strict'),crypto=require('node:crypto'),h=require('./lib/rentalTestHarness.cjs');
let sent=0,finish=[],threadHook;
h.setMock('./lib/mailer',{sendBusinessMailTracked:async()=>{sent++;return {sent:true,resendEmailId:'fixture'}}});
const delivery=h.load('convex/rentalEmailDelivery.ts'),worker=h.load('convex/rentalEmailMail.ts');
const secret='A'.repeat(43),secretHash=crypto.createHash('sha256').update(secret).digest('hex');
const account=h.put('accounts',{email:'renter@example.invalid'}),booking=h.put('bookings',{accountId:account._id,status:'pending_verification',guestEmail:account.email,checkoutPaidAt:Date.now(),verificationLateOverrideAt:Date.now(),lineItems:[]});
const link=h.put('account_access_links',{bookingId:booking._id,accountId:account._id,secretHash,createdAt:Date.now(),expiresAt:Date.now()+86400000});
const row=h.put('rental_email_deliveries',{bookingId:booking._id,kind:'paid_verification',key:'fixture',state:'sending',generation:1,attempts:1,dueAt:Date.now()+60000,recipientEmail:account.email,payloadStorageId:'blob',transport:'resend'});
const payload={to:account.email,subject:'Verify',html:`<a href="https://dbcinemarentals.com/account/access?next=verification#${secret}">Verify</a>`};
const ctx={db:h.db,storage:{get:async()=>new Blob([JSON.stringify(payload)])},runQuery:async(ref,args)=>delivery[ref.split('.')[1]].handler(ctx,args),runMutation:async(ref,args)=>{
 if(ref==='emailInbox.prepareRentalEmailThread'){if(threadHook)await threadHook();return {ok:true,tracked:false};}
 if(ref==='rentalEmailDelivery.deferReviewIfNotDueForDelivery')return false;
 if(ref==='rentalEmailDelivery.finish'){finish.push(args.result);return true;}
 throw Error(ref);
}};
const input={deliveryId:row._id,generation:1};
(async()=>{
 await worker.deliver.handler(ctx,input);assert.equal(sent,1,'a current exact claim can be sent');
 await h.db.patch(link._id,{expiresAt:Date.now()-1});await worker.deliver.handler(ctx,input);assert.equal(sent,1);assert.equal(finish.at(-1),'uncertain','expired cached claim is quarantined');
 await h.db.patch(link._id,{expiresAt:Date.now()+60000,usedAt:Date.now()});await worker.deliver.handler(ctx,input);assert.equal(sent,1,'used claim is never sent');
 await h.db.patch(link._id,{usedAt:undefined,bookingId:'bookings-other'});await worker.deliver.handler(ctx,input);assert.equal(sent,1,'another booking claim cannot be sent');
 await h.db.patch(link._id,{bookingId:booking._id,accountId:'accounts-other'});await worker.deliver.handler(ctx,input);assert.equal(sent,1,'another account claim cannot be sent');
 await h.db.patch(link._id,{accountId:account._id});row.generation=2;await worker.deliver.handler(ctx,input);assert.equal(sent,1,'stale worker generation cannot dispatch');row.generation=1;
 threadHook=async()=>{await h.db.patch(link._id,{usedAt:Date.now()})};await worker.deliver.handler(ctx,input);assert.equal(sent,1,'claim is rechecked after thread preparation');assert.equal(finish.at(-1),'skipped','A stale first attempt caught before contacting the provider is definitively suppressed');
 console.log('PASS prepared verification claim expiry, use, ownership and stale-generation fencing');
})().catch(error=>{console.error(error);process.exitCode=1;});
