const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');
const h = require('./lib/rentalTestHarness.cjs');
const { load, db, put } = h;
const marker = 'HANDOVER_PRIVATE_ALLOCATION_MARKER_8FA1';
const now = Date.now(), day = 86400000;
process.env.ADMIN_TOKEN = 'fixture-admin-not-for-production';
const account = put('accounts', {email:'manifest@example.invalid',normalizedEmail:'manifest@example.invalid',name:'Fixture Renter',emailVerifiedAt:now-1000});
put('normalized_account_email_migrations',{key:'accounts-v1',complete:true});
put('sessions',{token:'manifest-owner',accountId:account._id,expiresAt:now+600000});
const listing = put('listings',{title:'Fixture camera'});
const line = {listingId:listing._id,lineInstanceId:'line-fixture',title:'Fixture camera',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,3),pickupTime:'10:00',returnTime:'10:00',lineTotal:100};
const manifest = {version:1,capturedAt:now,stockHoldFingerprint:marker,lines:[{lineInstanceId:'line-fixture',listingId:listing._id,quantity:1,start:line.start,end:line.end,pickupTime:'10:00',returnTime:'10:00'}],rows:[{lineInstanceId:'line-fixture',listingId:listing._id,inventoryUnitId:'unit-fixture',managerItemId:marker,quantity:1,start:now,end:now+day}]};
const booking = put('bookings',{accountId:account._id,guestEmail:account.email,guestName:account.name,status:'confirmed',verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},idVerifiedAt:now-60000,verificationExpiresAt:now+90*day,checkoutPaidAt:now-60000,paidConfirmedAt:now-30000,stripeCheckoutSessionId:'cs_manifest_confirmed',stripePaymentIntentId:'pi_manifest_confirmed',lineItems:[line],fulfilment:'pickup',subtotal:100,discount:0,deliveryFee:0,depositAmount:0,total:100,currency:'GBP',initialHandoverAllocationManifest:manifest});
const guest = put('bookings',{...booking,_id:'manifest-guest',accountId:undefined,status:'pending_verification',idVerifyStatus:'required',idVerifiedAt:undefined,paidConfirmedAt:undefined,stripeCheckoutSessionId:'cs_manifest_guest',stripePaymentIntentId:'pi_manifest_guest'});
const invoiced = put('bookings',{...booking,_id:'manifest-invoiced',status:'returned'});
const ctx={db,scheduler:{runAfter:async()=>{},runAt:async()=>{}}};
const bookings=load('convex/bookings.ts'),accounts=load('convex/accounts.ts'),chat=load('convex/rentalChat.ts');
function noLeak(label,value){assert(value!==null && value!==undefined,`${label} should be available for its authorized fixture`);assert(!JSON.stringify(value).includes(marker),`${label} must not expose the private allocation manifest`);}
(async()=>{
  const page=await accounts.myBookingsPage.handler(ctx,{token:'manifest-owner',paginationOpts:{numItems:10,cursor:null}});
  assert(page.page.some(row=>row._id===booking._id),'the renter page includes the planted booking');noLeak('renter booking page',page);
  const status=await bookings.verificationProgress.handler(ctx,{token:'manifest-owner',bookingId:booking._id});noLeak('renter verification status',status);
  const guestStatus=await bookings.verificationProgress.handler(ctx,{checkoutSessionId:guest.stripeCheckoutSessionId,bookingId:guest._id});noLeak('guest verification status',guestStatus);
  assert.equal(await bookings.verificationProgress.handler(ctx,{checkoutSessionId:'cs_wrong',bookingId:guest._id}),null,'a different checkout cannot read the guest booking');
  const conversation=await chat.getConversation.handler(ctx,{token:'manifest-owner',bookingId:booking._id});noLeak('renter chat conversation',conversation);
  put('messages',{accountId:account._id,bookingId:booking._id,sender:'renter',text:'Question about my rental',at:now});
  const messages=await chat.messages.handler(ctx,{token:'manifest-owner',bookingId:booking._id,paginationOpts:{numItems:10,cursor:null}});noLeak('renter chat messages',messages);
  const invoice=await bookings.invoiceData.handler(ctx,{token:'manifest-owner',bookingId:invoiced._id});noLeak('renter invoice data',invoice);
  const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-manifest-pdf-'));
  try {
    fs.symlinkSync(path.join(root,'node_modules'),path.join(dir,'node_modules'),'dir');
    const outfile=path.join(dir,'route.mjs');await esbuild.build({entryPoints:[path.join(root,'src/app/api/invoice/[id]/route.ts')],outfile,bundle:true,format:'esm',platform:'node',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},logLevel:'silent'});
    const {GET}=await import('file://'+outfile);process.env.NEXT_PUBLIC_CONVEX_URL='https://synthetic.invalid';
    const originalFetch=global.fetch;global.fetch=async(_url,options)=>{const args=JSON.parse(options.body).args;return {json:async()=>({status:'success',value:await bookings.invoiceData.handler(ctx,args)})}};
    try {const req=new Request(`https://site.invalid/api/invoice/${invoiced._id}`,{headers:{authorization:'Bearer manifest-owner'}});req.nextUrl=new URL(req.url);const response=await GET(req,{params:Promise.resolve({id:invoiced._id})});assert.equal(response.status,200,'the authorized PDF is rendered');const pdf=Buffer.from(await response.arrayBuffer());const text=execFileSync('pdftotext',['-','-'],{input:pdf,encoding:'utf8'});assert(text.includes('Fixture camera'),'the real invoice content is present');assert(!text.includes(marker),'the rendered invoice must not expose the private allocation manifest');}
    finally {global.fetch=originalFetch;}
  } finally {fs.rmSync(dir,{recursive:true,force:true});delete process.env.NEXT_PUBLIC_CONVEX_URL;}
  console.log('PASS private initial handover manifest: authorized renter booking, verification and chat projections, guest verification, and real invoice PDF omit planted marker. Synthetic fixtures only.');
})().catch(error=>{console.error(error);process.exitCode=1});
