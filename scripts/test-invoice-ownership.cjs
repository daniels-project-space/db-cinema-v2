const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN='isolated-invoice-admin';
const owner=put('accounts',{email:'new-owner@example.invalid',normalizedEmail:'new-owner@example.invalid',name:'Linked customer',phone:'+44 7700 900123',address:'Owner billing address',emailVerifiedAt:Date.now()});
put('normalized_account_email_migrations',{key:'accounts-v1',complete:true});
const foreign=put('accounts',{email:'old-owner@example.invalid',name:'Other customer'});
for(const [token,accountId,expiresAt] of [['owner',owner._id,Date.now()+60000],['foreign',foreign._id,Date.now()+60000],['expired',owner._id,Date.now()-1],['missing-expiry',owner._id,undefined]])put('sessions',{token,accountId,expiresAt});
const listing=put('listings',{title:'Camera',r2Images:['/gear-camera.webp'],sourceImages:['https://source.example.invalid/camera.jpg']});
const booking=put('bookings',{accountId:owner._id,guestEmail:foreign.email,guestName:'Booking name',status:'returned',paidConfirmedAt:Date.now(),depositAmount:40.5,depositHoldAmount:81,depositHoldStatus:'released',depositRefunded:true,depositRefundAmount:40.5,subtotal:100,total:140.5,lineItems:[{listingId:listing._id,title:'Camera',qty:1,start:0,end:86400000,lineTotal:100,physicalAllocation:{version:'component-allocation-v1',id:'private-allocation-id',replacementValuePence:123456,components:[{inventoryUnitId:'private-unit-id',qty:1}]}}]});
const legacy=put('bookings',{...booking,_id:'legacy-invoice',accountId:undefined,guestEmail:' NEW-OWNER@example.invalid '});
const missingContact=put('bookings',{...booking,_id:'invoice-contact-fallback',guestName:undefined,guestEmail:undefined,guestPhone:undefined,address:undefined,billingAddress:undefined});
put('rental_security_charges',{bookingId:booking._id,accountId:owner._id,state:'paid',kind:'damage',reason:'Documented damage',paidPence:2000,refundedPence:500,customerId:'private-provider-customer'});
put('rental_security_charges',{bookingId:booking._id,accountId:foreign._id,state:'paid',kind:'damage',reason:'FOREIGN ASSESSMENT',paidPence:9000});
put('rental_security_charges',{bookingId:booking._id,accountId:owner._id,state:'notice_sent',kind:'late',reason:'UNPAID ASSESSMENT',amountPence:1000});
const fn=load('convex/bookings.ts').invoiceData.handler;
(async()=>{
const owned=await fn({db},{bookingId:booking._id,token:'owner'});assert.ok(owned);assert.equal(owned.customerName,'Booking name');assert.equal(owned.depositHoldAmount,81);assert.equal(owned.depositRefundAmount,40.5);assert.deepEqual(owned.equipmentImages,[['/gear-camera.webp','https://source.example.invalid/camera.jpg']]);
await db.patch(booking._id,{guestPhone:'0000000000'});
assert.equal((await fn({db},{bookingId:booking._id,token:'isolated-invoice-admin'})).customerPhone,'0000000000','Authorized invoice view preserves the contact captured on the legacy booking');
await db.patch(booking._id,{guestPhone:undefined});
const recoveredContact=await fn({db},{bookingId:missingContact._id,token:'owner'});assert.equal(recoveredContact.email,owner.email,'A verified owner email fills missing legacy invoice contact');assert.equal(recoveredContact.customerPhone,null,'Closed rentals do not expose handover phone details in invoice data');assert.equal(recoveredContact.billingAddress,null,'Closed rentals do not expose handover address details in invoice data');
assert(!JSON.stringify(owned).includes('private-allocation-id'));assert(!JSON.stringify(owned).includes('private-unit-id'));
const accounts=load('convex/accounts.ts');
const cancelledReceipt=put('bookings',{...booking,_id:'owner-cancelled-receipt',status:'cancelled',invoiceSnapshot:undefined});
const privateAddress='The Grand Building, Trafalgar Square, London, WC2N 5EJ';
const signedEvidence={format:1,version:'legacy',signer:'Owner',acceptedAt:1,particulars:{timeZone:'Europe/London',lineItems:[],address:privateAddress},documents:[{kind:'delivery-disclaimer',version:'legacy',text:{sections:[{h:'Delivery',p:'Return to '+privateAddress}]}}]};
const privateSnapshot=put('bookings',{...cancelledReceipt,_id:'owner-private-snapshot',agreementSnapshot:JSON.stringify(signedEvidence),
 invoiceSnapshot:{number:'legacy',agreementSnapshot:signedEvidence,address:privateAddress},
 returnStatement:{billingAddress:privateAddress}});
const renterSnapshot=await fn({db},{bookingId:privateSnapshot._id,token:'owner'});
assert.equal(renterSnapshot.agreementSnapshot,null,'Cancelled renter invoices do not expose historical signed handover details');
assert.equal(renterSnapshot.returnStatement.billingAddress,undefined);
assert(!JSON.stringify(renterSnapshot).includes(privateAddress));
const adminSnapshot=await fn({db},{bookingId:privateSnapshot._id,token:'isolated-invoice-admin'});
assert.deepEqual(adminSnapshot.agreementSnapshot,signedEvidence,'Admin evidence remains intact');
assert.deepEqual(privateSnapshot.invoiceSnapshot.agreementSnapshot,signedEvidence,'The stored signed evidence is unchanged');
const legacyPrivate=put('bookings',{...cancelledReceipt,_id:'owner-private-legacy',agreementSnapshot:JSON.stringify(signedEvidence)});
assert.equal((await fn({db},{bookingId:legacyPrivate._id,token:'owner'})).agreementSnapshot,null,'Legacy invoice reconstruction also protects signed details');
const cancelledStockPending=put('bookings',{...cancelledReceipt,_id:'owner-cancelled-stock-pending',checkoutSubstitutionStockPending:true});
const cancelledUnpaid=put('bookings',{...cancelledReceipt,_id:'owner-cancelled-unpaid',paidConfirmedAt:undefined});
const confirmedUnpaid=put('bookings',{...cancelledUnpaid,_id:'owner-confirmed-unpaid',status:'confirmed'});
const activeChanged=put('bookings',{...booking,_id:'owner-active-changed',status:'active',removedItems:[booking.lineItems[0]]});
const pendingVerification=put('bookings',{...booking,_id:'owner-verification-pending',status:'pending_verification'});
const accountList=await accounts.myBookings.handler({db},{token:'owner'});
const accountPage=await accounts.myBookingsPage.handler({db},{token:'owner',paginationOpts:{numItems:10,cursor:null}});
for(const rental of [cancelledReceipt,cancelledStockPending,cancelledUnpaid,confirmedUnpaid,activeChanged,pendingVerification]){
 const invoice=await fn({db},{bookingId:rental._id,token:'owner'});
 assert.equal(!!invoice,rental===cancelledReceipt);
 for(const rows of [accountList,accountPage.page])assert.equal(rows.find(row=>row._id===rental._id).receiptAvailable,!!invoice,'Receipt list and renter invoice endpoint agree');
 assert.equal(await fn({db},{bookingId:rental._id,token:'foreign'}),null);
}
for(const row of [accountList.find(row=>row._id===booking._id),accountPage.page.find(row=>row._id===booking._id)]){assert.equal(row.lineItems[0].physicalAllocation,undefined);assert.equal(row.lineItems[0].title,'Camera');assert.deepEqual(row.lineItems[0].imageSources,['/gear-camera.webp','https://source.example.invalid/camera.jpg']);}
assert(!(await accounts.myBookings.handler({db},{token:'foreign'})).some(row=>row._id===booking._id));
assert(!(await accounts.myBookingsPage.handler({db},{token:'foreign',paginationOpts:{numItems:10,cursor:null}})).page.some(row=>row._id===booking._id));
const operations=load('convex/rentalOperations.ts');
assert.equal(await operations.details.handler({db},{bookingId:booking._id,token:'foreign'}),null);
assert.equal((await operations.details.handler({db},{bookingId:booking._id,token:process.env.ADMIN_TOKEN})).lineItems[0].physicalAllocation.id,'private-allocation-id');
process.env.ADMIN_SESSION_VERIFICATION_V2='enabled';
await assert.rejects(operations.details.handler({db},{bookingId:booking._id,token:process.env.ADMIN_TOKEN}),/migration is not ready/);
delete process.env.ADMIN_SESSION_VERIFICATION_V2;
assert.equal(owned.assessmentPayments.length,1);assert.equal(owned.assessmentPayments[0].paid,20);assert.equal(owned.assessmentPayments[0].refunded,5);assert.equal(owned.assessmentClaims.length,2);assert.equal(owned.assessmentClaims.find(row=>row.state==='notice_sent').amount,10);assert(!JSON.stringify(owned).includes('private-provider-customer'));assert(!JSON.stringify(owned).includes('FOREIGN ASSESSMENT'));
owner.blockedAt=Date.now();assert.equal(await fn({db},{bookingId:booking._id,token:'owner'}),null);owner.blockedAt=undefined;
owner.emailVerificationRequired=true;assert.equal(await fn({db},{bookingId:booking._id,token:'owner'}),null);owner.emailVerifiedAt=Date.now();assert.equal(await fn({db},{bookingId:booking._id,token:'owner'}),null,'A previous verified timestamp does not bypass a new verification requirement');
assert.equal(await fn({db},{bookingId:legacy._id,token:'owner'}),null,'A linked account with verification still required cannot claim legacy invoices by email');owner.emailVerificationRequired=false;assert.ok(await fn({db},{bookingId:booking._id,token:'owner'}));
assert.equal(await fn({db},{bookingId:booking._id,token:'foreign'}),null);
assert.equal(await fn({db},{bookingId:booking._id,token:'expired'}),null);assert.equal(await fn({db},{bookingId:booking._id,token:'missing-expiry'}),null);
assert.equal(await fn({db},{bookingId:booking._id,token:'wrong'}),null);
assert.ok(await fn({db},{bookingId:legacy._id,token:'owner'}));
legacy.depositRefundAmount=undefined;assert.equal((await fn({db},{bookingId:legacy._id,token:'owner'})).depositRefundAmount,null);
assert.ok(await fn({db},{bookingId:booking._id,token:process.env.ADMIN_TOKEN}));
for(const key of ['stripePaymentIntentId','stripeDepositIntentId','idDocumentUrl','diditSessionId'])assert.equal(Object.hasOwn(owned,key),false);
const {GET:calendar}=load('src/app/api/booking-ics/[id]/route.ts');
process.env.NEXT_PUBLIC_CONVEX_URL='https://synthetic.invalid';
const realFetch=global.fetch;
global.fetch=async(_url,options)=>{const args=JSON.parse(options.body).args;return new Response(JSON.stringify({status:'success',value:await fn({db},args)}),{headers:{'content-type':'application/json'}})};
try {
 const request=(url,headers={})=>({nextUrl:new URL(url),headers:new Headers(headers)});
 const context={params:Promise.resolve({id:booking._id})};
 assert.equal((await calendar(request('https://site.invalid/api/booking-ics/x',{authorization:'Bearer owner'}),context)).status,200,'Calendar header authentication reaches the actual ownership check');
 assert.equal((await calendar(request('https://site.invalid/api/booking-ics/x',{authorization:'Bearer foreign'}),context)).status,403,'Another account cannot fetch the calendar');
 assert.equal((await calendar(request('https://site.invalid/api/booking-ics/x?token=owner'),context)).status,200,'Legacy token calendar links remain compatible');
 assert.equal((await calendar(request('https://site.invalid/api/booking-ics/x?token=owner',{authorization:'Bearer foreign'}),context)).status,403,'An explicit header takes precedence over the legacy token');
} finally {global.fetch=realFetch;}
console.log('PASS actual invoice query: permanent account ownership after email change; linked foreign same-email denial; expired/invalid sessions; legacy normalised email; admin access; blocked/unverified accounts, authorised catalogue image projection, safe security/name projection without private payment/identity identifiers.');
})().catch(e=>{console.error(e);process.exitCode=1});
