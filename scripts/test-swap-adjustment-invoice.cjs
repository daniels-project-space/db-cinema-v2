const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const { load, db, put, tables, setMock } = require("./lib/rentalTestHarness.cjs");
const { swapAdjustmentDocumentIdentity } = load("shared/swapAdjustmentDocument.ts");

const nodeInvoiceSource = fs.readFileSync(path.join(__dirname, "../convex/invoice.ts"), "utf8");
const invoiceMutationSource = fs.readFileSync(path.join(__dirname, "../convex/invoiceAdjustments.ts"), "utf8");
const invoiceRouteSource = fs.readFileSync(path.join(__dirname, "../src/app/api/invoice/[id]/route.ts"), "utf8");
assert.match(nodeInvoiceSource, /^\s*["']use node["']/);
assert.doesNotMatch(nodeInvoiceSource, /\binternal(?:Mutation|Query)\s*\(/);
assert.match(invoiceMutationSource, /export const claimSwapAdjustmentEmail\s*=\s*internalMutation\(/);
const adjustmentRoute = invoiceRouteSource.split('if (["swap-adjustment", "active-exchange-adjustment", "active-exchange-downgrade"]')[1]?.split('if (phase ===')[0];
assert.ok(adjustmentRoute, "All adjustment phases share the protected route");
assert.match(adjustmentRoute, /if \(!internalKey \|\| \x21receiptId\) return new Response\("Not found or unauthorized", \{ status: 403 \}\)/);
assert.match(adjustmentRoute, /req\.headers\.get\("x-invoice-key"\)/);
assert.match(adjustmentRoute, /sp\.get\("phase"\) === "active-exchange-downgrade" \? "activeExchangeDowngradeInvoice:adjustmentInvoiceData"/);
assert.match(adjustmentRoute, /sp\.get\("phase"\) === "active-exchange-adjustment" \? "activeExchangeInvoice:adjustmentInvoiceData" : "invoiceAdjustments:swapAdjustmentInvoiceData"/);
assert.match(adjustmentRoute, /args: \{ receiptId, bookingId: id, key: internalKey \}/);
assert.match(invoiceRouteSource, /invoiceAdjustments:swapAdjustmentInvoiceData/);
assert.match(invoiceRouteSource, /x-invoice-key/);

const sent=[];
const pdfRequests=[];
let duringPdf;
const originalFetch=global.fetch;
global.fetch=async(url,options={})=>{
  if(!String(url).includes("/api/invoice/"))return originalFetch(url,options);
  pdfRequests.push({url:String(url),options});
  await duringPdf?.();
  return new Response(Buffer.from("%PDF-1.4\nsynthetic adjustment PDF\n%%EOF"),{status:200,headers:{"content-type":"application/pdf"}});
};
process.env.INBOUND_REPLY_ADDRESS="support@resend-inbox.example.invalid";
const trackedMailer={
  sendMail:async(...args)=>{sent.push(args.at(-1));return true;},
  sendBusinessMailTracked:async payload=>{sent.push(payload);return {sent:true,ambiguous:false,resendEmailId:`resend-${payload.deliveryKey}`};},
};
setMock("./lib/mailer",trackedMailer);
setMock("./mailer",trackedMailer);
const invoice=load("convex/invoice.ts");
const invoiceAdjustments=load("convex/invoiceAdjustments.ts");
const emailInbox=load("convex/emailInbox.ts");
const bookings=load("convex/bookings.ts");
const invoiceHandlers={...invoice,...invoiceAdjustments,...emailInbox};
const account=put("accounts",{email:"renter@example.invalid",emailVerifiedAt:Date.now()});
const listing=put("listings",{title:"Lens kit"});
const unit=put("inventory_units",{name:"Lens kit",quantityOwned:1});
const start=Date.UTC(2026,10,1),end=Date.UTC(2026,10,2);
const booking=put("bookings",{accountId:account._id,guestEmail:account.email,status:"confirmed",lineItems:[{listingId:listing._id,title:"Lens kit",start,end,qty:1,lineTotal:104}],invoiceSnapshot:{number:"DBC-12345678"}});
put("reservations",{bookingId:booking._id,listingId:listing._id,inventoryUnitId:unit._id,start,end,qty:1,source:"site",status:"confirmed"});
const swap=put("rental_item_swaps",{bookingId:booking._id,accountId:account._id,status:"applied"});
booking.activeItemSwapId=swap._id;
const stock=put("swap_stock_applied_receipts",{swapId:swap._id,bookingId:booking._id,deliveryState:"pending",stockRisk:false});
const receipt=put("rental_swap_adjustment_receipts",{
  swapId:swap._id,bookingId:booking._id,accountId:account._id,recipientEmail:account.email,
  originalInvoiceNumber:"DBC-12345678",issuedAt:Date.now(),currency:"GBP",
  changes:[{lineIndex:0,oldTitle:"Camera kit",newTitle:"Lens kit",oldQty:1,newQty:1,oldLineTotalPence:8000,newLineTotalPence:10400}],
  cardChargePence:2400,cardRefundPence:0,accountCreditRestoredPence:500,requiresStockAck:true,
  emailState:"pending",lastAttemptAt:0,
});
const ctx={db,scheduler:{runAfter:async()=>{}},runMutation:async(reference,args)=>invoiceHandlers[reference.split(".").at(-1)].handler(ctx,args),runQuery:async(reference,args)=>invoiceHandlers[reference.split(".").at(-1)].handler(ctx,args)};

(async()=>{
  assert.notEqual(
    swapAdjustmentDocumentIdentity("swap_A",1,0).documentNumber,
    swapAdjustmentDocumentIdentity("swap_a",1,0).documentNumber,
    "Case-sensitive Convex IDs must not collapse to the same numbered document",
  );
  process.env.INVOICE_SECRET="fixture-invoice-secret";
  process.env.APP_URL="https://dbcinemarentals.example.invalid";
  assert.deepEqual(await invoiceAdjustments.dueSwapAdjustmentEmails.handler(ctx,{}),[receipt._id]);
  const waiting=await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:receipt._id});
  assert.deepEqual(waiting,{sent:false,waiting:true});
  assert.equal(sent.length,0,"Fenced equipment changes are not emailed before shared-stock acknowledgement");
  assert.equal(receipt.emailState,"pending");

  stock.deliveryState="acknowledged";
  stock.acknowledgedAt=Date.now();
  assert.equal(await invoiceAdjustments.swapAdjustmentInvoiceData.handler(ctx,{receiptId:receipt._id,bookingId:booking._id,key:process.env.INVOICE_SECRET}),null,"An acknowledged receipt still respects the active settlement fence");
  await bookings.markReturnedStatus.handler(ctx,{bookingId:booking._id});
  assert.equal(booking.status,"returned");
  assert.equal(booking.activeItemSwapId,undefined,"A clean return clears only the applied swap whose Rental Manager acknowledgement is saved");
  assert.equal(await invoiceAdjustments.swapAdjustmentInvoiceData.handler(ctx,{receiptId:receipt._id,bookingId:booking._id,key:"wrong"}),null,"PDF data is unavailable without the existing invoice secret");
  const adjustmentData=await invoiceAdjustments.swapAdjustmentInvoiceData.handler(ctx,{receiptId:receipt._id,bookingId:booking._id,key:process.env.INVOICE_SECRET});
  assert.equal(adjustmentData.documentType,"supplementary_invoice");
  assert.match(adjustmentData.documentNumber,/^DBC-SI-/);
  assert.equal(adjustmentData.originalInvoiceNumber,"DBC-12345678");
  booking.invoiceSnapshot=undefined;
  assert.equal((await invoiceAdjustments.swapAdjustmentInvoiceData.handler(ctx,{receiptId:receipt._id,bookingId:booking._id,key:process.env.INVOICE_SECRET})).originalInvoiceNumber,undefined,"Unverified historical invoice references are not presented as issued invoices");
  booking.invoiceSnapshot={number:"DBC-12345678"};
  assert.equal(adjustmentData.cardChargePence,2400);
  assert.equal(adjustmentData.accountCreditRestoredPence,500);
  assert.deepEqual(await invoiceAdjustments.swapAdjustmentInvoiceData.handler(ctx,{receiptId:receipt._id,bookingId:booking._id,key:process.env.INVOICE_SECRET}),adjustmentData,"The renderer data remains stable for the immutable receipt");

  const result=await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:receipt._id});
  assert.deepEqual(result,{sent:true});
  assert.equal(receipt.emailState,"sent");
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,account.email);
  assert.equal(sent[0].deliveryKey,`rental-context:rental-return:swap-${receipt._id}`);
  assert.match(sent[0].replyTo,/^gaffer\+[a-f0-9]{24}@resend-inbox\.example\.invalid$/);
  const trackedMessage=tables.get("email_messages").find(row=>row.providerId===sent[0].deliveryKey);
  const trackedThread=trackedMessage&&await db.get(trackedMessage.threadId);
  assert.ok(trackedMessage,"adjustment invoice email is recorded in the centralized inbox");
  assert.equal(trackedMessage.bookingId,booking._id);
  assert.equal(trackedMessage.state,"sent");
  assert.equal(trackedThread.bookingId,booking._id);
  assert.equal(trackedThread.accountId,account._id);
  assert.match(sent[0].subject,/supplementary invoice/i);
  assert.match(sent[0].subject,/DBC-SI-/);
  assert.equal(sent[0].attachments.length,1);
  assert.equal(Buffer.from(sent[0].attachments[0].content,"base64").subarray(0,5).toString(),"%PDF-");
  assert.equal(sent[0].attachments[0].filename,`${adjustmentData.documentNumber}.pdf`);
  assert.match(sent[0].html,/Camera kit/);
  assert.match(sent[0].html,/Lens kit/);
  assert.match(sent[0].html,/£24\.00/);
  assert.match(sent[0].html,/£5\.00/);
  assert.match(sent[0].html,/original invoice remains unchanged/);
  assert.equal(pdfRequests.length,1);
  assert.match(pdfRequests[0].url,/phase=swap-adjustment/);
  assert.match(pdfRequests[0].url,/receiptId=/);
  await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:receipt._id});
  assert.equal(sent.length,1,"a retried adjustment invoice remains idempotent");
  assert.equal(pdfRequests[0].options.headers["x-invoice-key"],process.env.INVOICE_SECRET);
  assert.deepEqual(await invoiceAdjustments.dueSwapAdjustmentEmails.handler(ctx,{}),[],"A sent adjustment is not retried");
  assert.deepEqual(await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:receipt._id}),{sent:false,waiting:true});
  assert.equal(sent.length,1,"Replaying the completed action does not send a duplicate");

  const refundSwap=put("rental_item_swaps",{bookingId:booking._id,accountId:account._id,status:"applied"});
  const creditNote=put("rental_swap_adjustment_receipts",{
    swapId:refundSwap._id,bookingId:booking._id,accountId:account._id,recipientEmail:account.email,
    originalInvoiceNumber:"DBC-12345678",issuedAt:Date.now(),currency:"GBP",
    changes:[{lineIndex:0,oldTitle:"Lens kit",newTitle:"Camera kit",oldQty:1,newQty:1,oldLineTotalPence:10400,newLineTotalPence:8000}],
    cardChargePence:0,cardRefundPence:2400,accountCreditRestoredPence:0,requiresStockAck:false,
    emailState:"pending",lastAttemptAt:0,
  });
  const creditData=await invoiceAdjustments.swapAdjustmentInvoiceData.handler(ctx,{receiptId:creditNote._id,bookingId:booking._id,key:process.env.INVOICE_SECRET});
  assert.equal(creditData.documentType,"credit_note");
  assert.match(creditData.documentNumber,/^DBC-CN-/);
  assert.equal(creditData.cardRefundPence,2400);
  await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:creditNote._id});
  assert.match(sent[1].subject,/credit note/i);
  assert.equal(sent[1].attachments.length,1);
  assert.match(sent[1].html,/£24\.00/);
  assert.equal(pdfRequests.length,2);

  const walletSwap=put("rental_item_swaps",{bookingId:booking._id,accountId:account._id,status:"applied"});
  const walletAdjustment=put("rental_swap_adjustment_receipts",{
    swapId:walletSwap._id,bookingId:booking._id,accountId:account._id,recipientEmail:account.email,
    originalInvoiceNumber:"DBC-12345678",issuedAt:Date.now(),currency:"GBP",
    changes:[{lineIndex:0,oldTitle:"Camera kit",newTitle:"Prime lens",oldQty:1,newQty:1,oldLineTotalPence:2000,newLineTotalPence:3000}],
    cardChargePence:0,cardRefundPence:0,accountCreditRestoredPence:0,accountCreditAppliedPence:1000,requiresStockAck:false,
    emailState:"pending",lastAttemptAt:0,
  });
  const walletData=await invoiceAdjustments.swapAdjustmentInvoiceData.handler(ctx,{receiptId:walletAdjustment._id,bookingId:booking._id,key:process.env.INVOICE_SECRET});
  assert.equal(walletData.documentType,"supplementary_invoice","account credit pays part or all of a new adjustment invoice");
  assert.match(walletData.documentNumber,/^DBC-SI-/);
  assert.equal(walletData.accountCreditAppliedPence,1000);
  assert.equal(swapAdjustmentDocumentIdentity(String(walletSwap._id),0,0,1000).documentType,"supplementary_invoice");
  await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:walletAdjustment._id});
  assert.match(sent[2].subject,/supplementary invoice/i);
  assert.match(sent[2].html,/Account credit applied/);
  assert.match(sent[2].html,/£10\.00/);
  assert.equal(sent[2].attachments.length,1);
  assert.equal(pdfRequests.length,3);

  const legacyEmail="legacy-adjustment@example.invalid";
  const legacyAccount=put("accounts",{email:legacyEmail,normalizedEmail:legacyEmail,emailVerifiedAt:Date.now()});
  put("normalized_account_email_migrations",{key:"accounts-v1",complete:true});
  const legacyBooking=put("bookings",{guestEmail:legacyEmail,status:"confirmed"});
  const legacySwap=put("rental_item_swaps",{bookingId:legacyBooking._id,accountId:legacyAccount._id,status:"applied"});
  const legacyReceipt=put("rental_swap_adjustment_receipts",{
    swapId:legacySwap._id,bookingId:legacyBooking._id,accountId:legacyAccount._id,recipientEmail:legacyEmail,
    originalInvoiceNumber:"DBC-LEGACY",issuedAt:Date.now(),currency:"GBP",changes:receipt.changes,
    cardChargePence:0,cardRefundPence:1000,accountCreditRestoredPence:0,requiresStockAck:false,
    emailState:"pending",lastAttemptAt:0,
  });
  const legacyArgs={receiptId:legacyReceipt._id,bookingId:legacyBooking._id,key:process.env.INVOICE_SECRET};
  assert.ok(await invoiceAdjustments.swapAdjustmentInvoiceData.handler(ctx,legacyArgs),"A uniquely verified legacy owner can receive an adjustment PDF");
  const duplicate=put("accounts",{email:legacyEmail,normalizedEmail:legacyEmail,emailVerifiedAt:Date.now()});
  assert.equal(await invoiceAdjustments.swapAdjustmentInvoiceData.handler(ctx,legacyArgs),null,"Ambiguous legacy ownership cannot render adjustment data");
  assert.equal(await invoiceAdjustments.claimSwapAdjustmentEmail.handler(ctx,{receiptId:legacyReceipt._id}),null,"Ambiguous legacy ownership cannot claim an adjustment email");
  const beforeLegacy=sent.length, beforePdf=pdfRequests.length;
  assert.deepEqual(await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:legacyReceipt._id}),{sent:false,waiting:true});
  assert.equal(sent.length,beforeLegacy);
  assert.equal(pdfRequests.length,beforePdf,"No PDF is fetched after ownership becomes ambiguous");
  await db.delete(duplicate._id);
  legacyBooking.accountAccessRequired=true;
  assert.equal(await invoiceAdjustments.claimSwapAdjustmentEmail.handler(ctx,{receiptId:legacyReceipt._id}),null,"Legacy email matching cannot bypass account access restrictions");
  legacyBooking.accountAccessRequired=false;
  assert.deepEqual(await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:legacyReceipt._id}),{sent:true},"A resolved legacy owner can receive the adjustment");
  assert.equal(sent.length,beforeLegacy+1);

  const changedBooking=put("bookings",{accountId:account._id,status:"confirmed"});
  const changedSwap=put("rental_item_swaps",{bookingId:changedBooking._id,accountId:account._id,status:"applied"});
  const changedReceipt=put("rental_swap_adjustment_receipts",{swapId:changedSwap._id,bookingId:changedBooking._id,accountId:account._id,recipientEmail:account.email,originalInvoiceNumber:"DBC-CHANGED",issuedAt:Date.now(),currency:"GBP",changes:receipt.changes,cardChargePence:0,cardRefundPence:1000,accountCreditRestoredPence:0,requiresStockAck:false,emailState:"pending",lastAttemptAt:0});
  changedBooking.accountId=legacyAccount._id;
  assert.equal(await invoiceAdjustments.swapAdjustmentInvoiceData.handler(ctx,{receiptId:changedReceipt._id,bookingId:changedBooking._id,key:process.env.INVOICE_SECRET}),null,"Changed linked ownership cannot render adjustment data");
  assert.equal(await invoiceAdjustments.claimSwapAdjustmentEmail.handler(ctx,{receiptId:changedReceipt._id}),null,"Changed linked ownership cannot claim an adjustment email");

  const currentEmail="current-adjustment@example.invalid";
  const currentAccount=put("accounts",{email:currentEmail,normalizedEmail:currentEmail,emailVerifiedAt:Date.now()});
  const currentBooking=put("bookings",{accountId:currentAccount._id,guestEmail:"former@example.invalid",status:"confirmed"});
  const currentSwap=put("rental_item_swaps",{bookingId:currentBooking._id,accountId:currentAccount._id,status:"applied"});
  const makeStaleReceipt=()=>put("rental_swap_adjustment_receipts",{swapId:currentSwap._id,bookingId:currentBooking._id,accountId:currentAccount._id,recipientEmail:"former@example.invalid",originalInvoiceNumber:"DBC-CURRENT",issuedAt:Date.now(),currency:"GBP",changes:receipt.changes,cardChargePence:0,cardRefundPence:1000,accountCreditRestoredPence:0,requiresStockAck:false,emailState:"pending",lastAttemptAt:0});
  const staleReceipt=makeStaleReceipt();
  currentAccount.emailVerificationRequired=true;
  assert.equal(await invoiceAdjustments.claimSwapAdjustmentEmail.handler(ctx,{receiptId:staleReceipt._id}),null,"An unverified replacement address cannot receive an adjustment");
  currentAccount.emailVerificationRequired=false;
  const duplicateCurrent=put("accounts",{email:currentEmail,normalizedEmail:currentEmail,emailVerifiedAt:Date.now()});
  assert.equal(await invoiceAdjustments.claimSwapAdjustmentEmail.handler(ctx,{receiptId:staleReceipt._id}),null,"An ambiguous replacement address cannot receive an adjustment");
  await db.delete(duplicateCurrent._id);
  currentAccount.blockedAt=Date.now();
  assert.equal(await invoiceAdjustments.claimSwapAdjustmentEmail.handler(ctx,{receiptId:staleReceipt._id}),null,"A restricted account cannot redirect the adjustment");
  delete currentAccount.blockedAt;
  for(const state of ["processing","uncertain","failed","sent"]){
    const fencedReceipt=makeStaleReceipt();
    put("email_messages",{providerId:`rental-context:rental-return:swap-${fencedReceipt._id}`,state,direction:"out",recipient:"former@example.invalid"});
    assert.equal(await invoiceAdjustments.claimSwapAdjustmentEmail.handler(ctx,{receiptId:fencedReceipt._id}),null,`A ${state} outbox keeps its original recipient`);
    assert.equal(fencedReceipt.recipientEmail,"former@example.invalid");
  }
  const beforeRecovered=sent.length;
  assert.deepEqual(await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:staleReceipt._id}),{sent:true},"A never-sent adjustment can follow the uniquely verified current account email");
  assert.equal(sent.length,beforeRecovered+1);
  assert.equal(sent.at(-1).to,currentEmail);
  assert.equal(staleReceipt.recipientEmail,currentEmail);
  assert.deepEqual(await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:staleReceipt._id}),{sent:false,waiting:true});
  assert.equal(sent.length,beforeRecovered+1,"Recovery replay cannot send twice");

  const raceReceipt=put("rental_swap_adjustment_receipts",{...receipt,_id:undefined,emailState:"pending",lastAttemptAt:0,sentAt:undefined});
  const beforeSwapRace=sent.length;
  duringPdf=()=>db.patch(stock._id,{stockRisk:true});
  assert.deepEqual(await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:raceReceipt._id}),{sent:false});
  assert.equal(sent.length,beforeSwapRace,"Stock risk that reopens during PDF rendering stops the email before an outbox claim");
  assert(!(tables.get("email_messages")??[]).some(row=>row.providerId===`rental-context:rental-return:swap-${raceReceipt._id}`));
  duringPdf=undefined;
  await db.patch(stock._id,{stockRisk:false});
  await db.patch(raceReceipt._id,{lastAttemptAt:0});
  const dispatchRace={...ctx,runQuery:async(ref,args)=>{
    if(ref==="emailInbox.beforeRentalSwapAdjustmentEmail")await db.patch(stock._id,{stockRisk:true});
    return ctx.runQuery(ref,args);
  }};
  assert.deepEqual(await invoice.swapAdjustmentEmail.handler(dispatchRace,{receiptId:raceReceipt._id}),{sent:false});
  assert.equal(sent.length,beforeSwapRace,"A newly re-opened stock issue after the outbox claim still stops transport");
  const suppressed=(tables.get("email_messages")??[]).find(row=>row.providerId===`rental-context:rental-return:swap-${raceReceipt._id}`);
  assert.match(suppressed.error,/equipment change could not be confirmed/i);
  await db.patch(stock._id,{stockRisk:false});
  await db.patch(raceReceipt._id,{lastAttemptAt:0});
  assert.deepEqual(await invoice.swapAdjustmentEmail.handler(ctx,{receiptId:raceReceipt._id}),{sent:true});
  assert.equal(sent.length,beforeSwapRace+1,"The same adjustment can send once after stock is reconciled");

  const documentPath=path.join(__dirname,"../src/lib/invoice/SwapAdjustmentDocument.tsx");
  const compiled=ts.transpileModule(fs.readFileSync(documentPath,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const componentModule=new Module(documentPath,module);
  componentModule.filename=documentPath;
  componentModule.paths=Module._nodeModulePaths(path.dirname(documentPath));
  const originalLoad=Module._load;
  Module._load=function(request,parent,isMain){
    if(request==="../site"&&parent?.filename===documentPath)return {CONTACT_EMAIL:"invoices@example.invalid"};
    return originalLoad.call(this,request,parent,isMain);
  };
  try {
    componentModule._compile(compiled,documentPath);
  } finally {
    Module._load=originalLoad;
  }
  const React=require("react");
  const {renderToBuffer}=require("@react-pdf/renderer");
  const {SwapAdjustmentDocument}=componentModule.exports;
  const {spawnSync}=require('node:child_process');
  for(const data of [adjustmentData,creditData,walletData]){
    const rendered=await renderToBuffer(React.createElement(SwapAdjustmentDocument,{data}));
    const extracted=spawnSync('pdftotext',['-','-'],{input:rendered,encoding:'utf8'});
    assert.equal(extracted.status,0,'PDF text extraction succeeds');
    assert.doesNotMatch(extracted.stdout,/The Grand Building|Waterstones|WC2N\s*5EJ/i,'Adjustment PDFs never embed the private meeting point or risk sending stale disclosure');
  }
  for(const data of [adjustmentData,creditData,walletData]){
    const rendered=await renderToBuffer(React.createElement(SwapAdjustmentDocument,{data}));
    assert.equal(rendered.subarray(0,5).toString(),"%PDF-","Both adjustment types render as real PDFs");
    assert.ok(rendered.length>1000);
  }
  console.log("PASS swap adjustment documents: immutable original invoice, server-secret PDF data, stock-ack gate, supplementary invoice, credit note, account-credit separation, attached valid PDFs and idempotent email replay; synthetic data/mail only.");
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  global.fetch=originalFetch;
  delete process.env.INVOICE_SECRET;
  delete process.env.APP_URL;
});
