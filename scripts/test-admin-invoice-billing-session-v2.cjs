const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),esbuild=require('esbuild');
const {webcrypto,createHash}=require('node:crypto');
const h=require('./lib/rentalTestHarness.cjs');
global.crypto??=webcrypto;
const hash=value=>createHash('sha256').update(value).digest('hex');
const identity='https://identity.example|billing-invoice-fixture';
const readToken='a'.repeat(64),writeToken='b'.repeat(64),legacyToken='legacy-invoice-admin';
process.env.ADMIN_TOKEN=legacyToken;
process.env.ADMIN_SESSION_BILLING_PORTAL_V2='enabled';
process.env.ADMIN_SESSION_SCOPES_V2=JSON.stringify({[identity]:['customers:read','rentals:read','payments:read','payments:write']});
let ready=true;
const access=h.load('convex/adminAccountSessionV2.ts');
h.setMock('./adminAccountSessionV2',{...access,adminSessionMigrationReady:()=>ready});
h.setMock('../adminAccountSessionV2',{...access,adminSessionMigrationReady:()=>ready});
const bookings=h.load('convex/bookings.ts');
const extensions=h.load('convex/rentalExtensions.ts');
const {rentalExtensionInvoiceNumber}=h.load('shared/rentalExtensionInvoice.ts');
const sessions=h.load('convex/adminSessionsV2.ts');
const owner=h.put('accounts',{email:'billing-owner@example.invalid',name:'Billing Owner'});
const foreign=h.put('accounts',{email:'billing-foreign@example.invalid',name:'Other Renter'});
const listing=h.put('listings',{title:'Sony FX3',r2Images:['/sony-fx3.webp']});
const now=Date.now();
const booking=h.put('bookings',{accountId:owner._id,guestEmail:owner.email,guestName:owner.name,status:'returned',paidConfirmedAt:now,total:180,subtotal:180,depositAmount:50,lineItems:[{listingId:listing._id,title:'Sony FX3',qty:1,start:now-86400000,end:now,lineTotal:180}]});
const extensionBooking=h.put('bookings',{accountId:owner._id,guestEmail:owner.email,status:'returned',lineItems:[]});
const extension=h.put('booking_change_requests',{bookingId:extensionBooking._id,accountId:owner._id,type:'extend',status:'applied',priceDelta:30,cardPaidPence:3000,settlementKind:'stripe',paymentIntentId:'pi_ext_billing',stripePaymentLinkId:'cs_ext_billing'});
const extensionLine={title:'Sony FX3',qty:1,start:now,end:now,amountPence:3000};
extension.supplementalInvoice={bookingId:extensionBooking._id,extensionId:extension._id,number:rentalExtensionInvoiceNumber(extension._id),issuedAt:now,currency:'GBP',customerName:owner.name,totalDuePence:3000,cardPaidPence:3000,accountCreditAppliedPence:0,securityAuthorizationPence:0,securityAuthorizationStatus:'not required',paymentIntentId:extension.paymentIntentId,sessionId:extension.stripePaymentLinkId,lines:[extensionLine]};
extensionBooking.extensionCharges=[{requestId:extension._id,title:extensionLine.title,qty:extensionLine.qty,start:extensionLine.start,end:extensionLine.end,lineTotal:30}];
h.put('bookings',{accountId:owner._id,guestEmail:owner.email,guestName:owner.name,status:'confirmed',verificationProvider:'stripe',total:90,subtotal:90,depositAmount:20,lineItems:[{listingId:listing._id,title:'Sony FX3',qty:1,start:now,end:now+86400000,lineTotal:90}]});
h.put('bookings',{accountId:owner._id,guestEmail:owner.email,guestName:owner.name,status:'cancelled',verificationProvider:'stripe',total:75,subtotal:75,depositAmount:20,lineItems:[{listingId:listing._id,title:'Sony FX3',qty:1,start:now,end:now+86400000,lineTotal:75}]});
h.put('bookings',{accountId:foreign._id,guestEmail:foreign.email,guestName:foreign.name,status:'returned',paidConfirmedAt:now,total:50,subtotal:50,depositAmount:20,lineItems:[{listingId:listing._id,title:'Sony FX3',qty:1,start:now-86400000,end:now,lineTotal:50}]});
const ctx={db:h.db,auth:{getUserIdentity:async()=>({tokenIdentifier:identity})}};
h.put('sessions',{token:'owner-renter-token',accountId:owner._id,expiresAt:now+60000});
h.put('sessions',{token:'foreign-renter-token',accountId:foreign._id,expiresAt:now+60000});

(async()=>{
  const financeReadToken='c'.repeat(64);
  for(const [token,scopes] of [[readToken,['payments:read']],[writeToken,['payments:write']],[financeReadToken,['customers:read','rentals:read','payments:read']]])
    await sessions.createSession.handler(ctx,{tokenDigest:hash(token),principalId:`admin:${hash(identity)}`,scopes,expiresAt:now+60000});

  h.put("deposit_refund_retry_audit",{bookingId:booking._id,requestId:"fixture-audit-request",refundId:"re_fixture_audit",capturedHold:false,reason:"Fixture internal retry explanation",createdAt:now});
  const depositStatus = token => bookings.depositSettlementStatus.handler(ctx,{token,bookingId:booking._id});
  const settlement=await depositStatus(financeReadToken);
  assert.equal(settlement.amount,50,'A scoped admin can load the exact deposit settlement for this rental');
  assert.equal(settlement.retryAudit[0].reason,'Fixture internal retry explanation','Finance-scoped reads include the saved retry reason');
  assert.equal(booking.depositRefundRetryAudit,undefined,'The internal reason is not embedded in renter booking records');
  for(const token of [readToken,writeToken,legacyToken,'owner-renter-token','foreign-renter-token']){
    await assert.rejects(depositStatus(token),/unauthorized/i,'Deposit settlement requires the same finance read scopes as rental settlement');
  }

  const page=await bookings.adminInvoicePage.handler(ctx,{token:readToken,accountId:owner._id,paginationOpts:{numItems:10,cursor:null}});
  assert(page.page.some(row=>row._id===booking._id)&&page.page.every(row=>row.guestEmail===owner.email),'The read-scoped admin invoice list contains only the selected account rentals');
  await assert.rejects(bookings.adminInvoicePage.handler(ctx,{token:legacyToken,accountId:owner._id,paginationOpts:{numItems:10,cursor:null}}),/unauthorized/,'Billing V2 does not accept the legacy admin token for invoice lists');

  const invoice=await bookings.invoiceData.handler(ctx,{bookingId:booking._id,token:readToken});
  assert.equal(invoice?.customerName,'Billing Owner','A valid payments:read session opens the selected rental invoice');
  assert.doesNotMatch(JSON.stringify(invoice),/Fixture internal retry explanation/,'Invoice details do not contain internal retry notes');
  const unpaidConfirmed=(await ctx.db.query('bookings').collect()).find(row=>row.status==='confirmed');
  const unpaidCancelled=(await ctx.db.query('bookings').collect()).find(row=>row.status==='cancelled');
  for(const candidate of [unpaidConfirmed,unpaidCancelled]){
    assert(candidate,'Synthetic unpaid record exists');
    assert.equal(await bookings.invoiceData.handler(ctx,{bookingId:candidate._id,token:readToken}),null,'An admin cannot render a receipt for a confirmed or cancelled record with no settled payment');
    assert.equal(await bookings.invoiceData.handler(ctx,{bookingId:candidate._id,token:'owner-renter-token'}),null,'The renter cannot render a receipt for a confirmed or cancelled record with no settled payment');
  }
  const managementPage=await bookings.adminInvoicePage.handler(ctx,{token:readToken,accountId:owner._id,paginationOpts:{numItems:10,cursor:null}});
  assert(managementPage.page.some(row=>row.status==='confirmed')&&managementPage.page.some(row=>row.status==='cancelled'),'Blocking an unpaid receipt does not remove its rental from the admin management record list');
  assert.equal(await bookings.invoiceData.handler(ctx,{bookingId:booking._id}),null,'Missing admin credentials cannot read invoice details');
  assert.equal(await bookings.invoiceData.handler(ctx,{bookingId:booking._id,token:writeToken}),null,'payments:write alone cannot read an invoice');
  assert.equal(await bookings.invoiceData.handler(ctx,{bookingId:booking._id,token:legacyToken}),null,'The legacy admin token is denied when Billing V2 is active');
  assert.equal((await bookings.invoiceData.handler(ctx,{bookingId:booking._id,token:'owner-renter-token'}))?.customerName,'Billing Owner','Renter ownership access remains available under Billing V2');
  assert.equal(await bookings.invoiceData.handler(ctx,{bookingId:booking._id,token:'foreign-renter-token'}),null,'A renter cannot open another account’s invoice');
  for (const token of [financeReadToken, 'owner-renter-token']) {
    const docs=await extensions.supplementalInvoiceSummaries.handler(ctx,{bookingIds:[extensionBooking._id],token});
    assert.equal(docs[0]?.number,extension.supplementalInvoice.number);
  }
  for (const token of [readToken, writeToken, legacyToken, 'foreign-renter-token'])
    assert.deepEqual(await extensions.supplementalInvoiceSummaries.handler(ctx,{bookingIds:[extensionBooking._id],token}),[]);

  const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-admin-invoice-v2-'));
  fs.symlinkSync(path.join(root,'node_modules'),path.join(dir,'node_modules'),'dir');
  await esbuild.build({entryPoints:[path.join(root,'src/app/api/invoice/[id]/route.ts')],bundle:true,format:'esm',platform:'node',packages:'external',jsx:'automatic',alias:{'@':path.join(root,'src')},outfile:path.join(dir,'route.mjs'),logLevel:'silent'});
  const {GET}=await import('file://'+path.join(dir,'route.mjs'));
  process.env.NEXT_PUBLIC_CONVEX_URL='https://billing-invoice-fixture.invalid';
  const originalFetch=global.fetch;
  global.fetch=async(url,options)=>{
    assert.equal(String(url),'https://billing-invoice-fixture.invalid/api/query');
    const query=JSON.parse(options.body);
    const functions={'bookings:invoiceData':bookings.invoiceData,'bookings:returnStatementData':bookings.returnStatementData,'rentalExtensions:supplementalInvoiceData':extensions.supplementalInvoiceData};
    assert.ok(functions[query.path]);
    const value=await functions[query.path].handler(ctx,query.args);
    return new Response(JSON.stringify({status:'success',value}),{headers:{'content-type':'application/json'}});
  };
  try{
    const request = (token, search = {}, bookingId = booking._id) => {
      const url = new URL(`https://dbcinemarentals.com/api/invoice/${bookingId}`);
      for (const [name,value] of Object.entries(search)) url.searchParams.set(name,value);
      const req = new Request(url, {headers:token?{authorization:`Bearer ${token}`}:{}});
      req.nextUrl = url;
      return req;
    };
    const params={params:Promise.resolve({id:booking._id})};
    assert.equal((await GET(request(undefined),params)).status,403,'The actual PDF route denies a request without credentials');
    assert.equal((await GET(request(writeToken),params)).status,403,'The actual PDF route denies an admin with only payments:write');
    assert.equal((await GET(request(legacyToken),params)).status,403,'The actual PDF route denies the legacy admin token under V2');
    const response=await GET(request(readToken),params);
    assert.equal(response.status,200,'The real invoice PDF route succeeds after selected-account list → detail authorization');
    assert.equal(response.headers.get('content-type'),'application/pdf');
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0,5).toString(),'%PDF-','The route returns a rendered PDF document');
    const extensionSearch={phase:'extension',extensionId:extension._id};
    const extensionParams={params:Promise.resolve({id:extensionBooking._id})};
    const extensionPdf=(token,search=extensionSearch)=>GET(request(token,search,extensionBooking._id),extensionParams);
    for (const token of [financeReadToken,'owner-renter-token']) {
      const pdf=await extensionPdf(token);
      assert.equal(pdf.status,200,'Authorized staff and the renter can render the issued extension PDF');
      assert.match(pdf.headers.get('content-disposition'),new RegExp(extension.supplementalInvoice.number));
      assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
    }
    for (const token of [readToken,writeToken,legacyToken,'foreign-renter-token'])
      assert.equal((await extensionPdf(token)).status,403);
    assert.equal((await extensionPdf(undefined,{...extensionSearch,token:'owner-renter-token'})).status,403);
    const scope = {expectedAccountId:owner._id};
    assert.equal((await GET(request(readToken,scope),params)).status,200,'The signed-in selected-account shortcut renders a private invoice');
    assert.equal((await GET(request(readToken,{expectedAccountId:foreign._id}),params)).status,403,'Changing the quoted account cannot fetch the same invoice');
    assert.equal((await GET(request('owner-renter-token',scope),params)).status,403,'The private Gaffer shortcut requires an admin billing session');
    assert.equal((await GET(request(undefined,{...scope,token:readToken}),params)).status,403,'The scoped shortcut accepts credentials only in the header');
    const returnScope = {...scope,phase:'return'};
    assert.equal((await GET(request(readToken,returnScope),params)).status,404,'An authorized request cannot download a draft or missing statement');
    assert.equal((await GET(request(readToken,{...scope,phase:'assessment'}),params)).status,403,'The selected-account shortcut cannot be used with an unsupported document phase');
    await h.db.patch(booking._id,{status:"returned",returnStatement:{
      number:'DBC-R-BILLING-FIXTURE',issuedAt:now,actualReturnedAt:now,
      customerName:owner.name,lineItems:[{title:'Sony FX3',qty:1,start:now-86400000,end:now,lineTotal:180}],
      subtotal:180,discount:0,deliveryFee:0,creditApplied:0,checkoutPaid:180,securityPaid:0,
      lateAssessed:0,lateWaived:0,lateBreakdown:[],billingAddress:"Fixture private billing address",
    }});
    const statement=await GET(request(readToken,returnScope),params);
    assert.equal(statement.status,200,'The selected-account request renders the issued return statement');
    assert.match(statement.headers.get('content-disposition'),/DbCinema-return-/);
    assert.equal(Buffer.from(await statement.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
    assert.equal((await GET(request(readToken,{...returnScope,expectedAccountId:foreign._id}),params)).status,403);
    assert.equal((await GET(request('owner-renter-token',returnScope),params)).status,403);
    assert.equal((await GET(request(undefined,{...returnScope,token:readToken}),params)).status,403);
    await h.db.patch(booking._id,{removedItems:[booking.lineItems[0]]});
    assert.equal((await GET(request('owner-renter-token'),params)).status,403,'The old original invoice cannot be reconstructed');
    assert.equal((await GET(request('owner-renter-token',{phase:'return'}),params)).status,200,'The issued return statement stays downloadable');
    const returnView = await bookings.returnStatementData.handler(ctx,{bookingId:booking._id,token:'owner-renter-token'});
    assert.doesNotMatch(JSON.stringify(returnView),/Fixture internal retry explanation/,'The renter return statement does not expose the internal retry note');
    assert.equal(returnView.returnStatement.billingAddress,undefined);
    assert.equal(returnView.returnStatement.pickupDetailsVisible,false);
    await h.db.patch(booking._id,{accountId:foreign._id});
    try {
      assert.equal((await GET(request(readToken,scope),params)).status,403,'A reassigned rental cannot satisfy the previously selected account scope');
      assert.equal((await GET(request(readToken,returnScope),params)).status,403,'Reassigning the rental also revokes access to its scoped return statement');
    } finally { await h.db.patch(booking._id,{accountId:owner._id}); }
    await h.db.patch(booking._id,{accountId:undefined});
    try {
      const legacyStatement = await GET(request(readToken,{phase:'return'}),params);
      assert.equal(legacyStatement.status,200,'Staff with billing read access can download a legacy return without a linked account');
      assert.equal(Buffer.from(await legacyStatement.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
      assert.equal((await GET(request('foreign-renter-token',{phase:'return'}),params)).status,403);
    } finally { await h.db.patch(booking._id,{accountId:owner._id}); }

  }finally{global.fetch=originalFetch;fs.rmSync(dir,{recursive:true,force:true});}
  await sessions.revoke.handler(ctx,{tokenDigest:hash(readToken)});
  assert.equal(await bookings.invoiceData.handler(ctx,{bookingId:booking._id,token:readToken}),null,'Revoking a billing session removes invoice detail access');
  console.log('PASS admin invoice Billing V2: selected-account list, payments:read detail and real PDF route; wrong scope, legacy token and foreign renter denied, owner renter retained. Synthetic account data only.');
})().catch(error=>{console.error(error);process.exitCode=1});
