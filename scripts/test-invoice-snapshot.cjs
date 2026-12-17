const assert=require("node:assert/strict");
const {load,db,put}=require("./lib/rentalTestHarness.cjs");

const account=put("accounts",{email:"invoice@example.invalid",name:"Invoice Renter"});
const listing=put("listings",{title:"Sony FX3",reviewedImageUrls:["https://images.example.invalid/fx3.jpg"]});
const line={listingId:listing._id,title:"Sony FX3",start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),qty:1,lineTotal:80};
const booking=put("bookings",{
  accountId:account._id,guestEmail:account.email,guestName:account.name,status:"confirmed",idVerifyStatus:"verified",checkoutPaidAt:Date.now(),paidConfirmedAt:Date.now(),
  lineItems:[line],subtotal:80,discount:0,deliveryFee:0,creditApplied:0,membershipCreditApplied:0,depositAmount:50,total:80,
  fulfilment:"pickup",currency:"GBP",agreementDocs:[],
});
const bookings=load("convex/bookings.ts"),invoice=load("convex/invoice.ts");
const {initialInvoiceSnapshot}=load("convex/lib/initialInvoiceSnapshot.ts");
const {invoiceDeliveryLineItemLabel}=load("shared/rentalDeliveryQuote.ts");
const ctx={db};
ctx.runQuery=async(reference,args)=>bookings[reference.split(".").at(-1)].handler(ctx,args);
ctx.runMutation=async(reference,args)=>bookings[reference.split(".").at(-1)].handler(ctx,args);

(async()=>{
  process.env.INVOICE_SECRET="fixture-invoice-secret";
  booking._creationTime=Date.UTC(2029,0,1)+0.5;
  const firstIssue=await bookings.invoiceData.handler(ctx,{bookingId:booking._id,key:process.env.INVOICE_SECRET});
  assert.equal(firstIssue.issuedAt,Date.UTC(2029,0,1),"Fractional Convex timestamps must produce a valid invoice timestamp");
  const serialized={...firstIssue,lineItems:firstIssue.lineItems.map(row=>Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b))))};
  await assert.rejects(bookings.saveInitialInvoiceSnapshot.handler(ctx,{bookingId:booking._id,snapshot:{...serialized,lineItems:[{...serialized.lineItems[0],lineTotal:999}]}}),/rental changed/);
  await bookings.saveInitialInvoiceSnapshot.handler(ctx,{bookingId:booking._id,snapshot:serialized});
  const originalFetch=global.fetch;
  global.fetch=async()=>({ok:false});
  const prepared=await invoice.invoiceEmail.handler(ctx,{bookingId:booking._id,prepareOnly:true});
  global.fetch=originalFetch;
  assert(prepared?.html.includes("Sony FX3"));
  assert.equal(booking.invoiceSnapshot.number,`DBC-${String(booking._id).slice(-8).toUpperCase()}`);
  assert.equal(booking.invoiceSnapshot.email,account.email);
  assert.equal(booking.invoiceSnapshot.lineItems[0].title,"Sony FX3");

  booking.lineItems=[{...line,title:"New lens kit",lineTotal:120}];
  booking.subtotal=120;booking.total=120;
  process.env.INVOICE_SECRET="fixture-invoice-secret";
  const downloaded=await bookings.invoiceData.handler(ctx,{bookingId:booking._id,key:process.env.INVOICE_SECRET});
  assert.equal(downloaded.lineItems[0].title,"Sony FX3","The invoice PDF query keeps the originally issued equipment snapshot");
  assert.equal(downloaded.total,80,"Later booking edits do not rewrite the issued invoice total");

  const refund=put("rental_refunds", { bookingId: booking._id, amountPence: 1500, reason: "Rental adjustment", status: "succeeded" });
  const credit=put("credits",{accountId:account._id,bookingId:booking._id,amount:5,remaining:5,status:"active"});
  put("credit_issues",{requestId:"rental-credit-restore-addition-example",bookingId:booking._id,accountId:account._id,creditId:credit._id,amountPence:500,createdAt:Date.now(),expiresAt:Date.now()+86400000});
  put("credit_issues",{requestId:`rental-cancellation-${booking._id}`,bookingId:booking._id,accountId:account._id,creditId:credit._id,amountPence:1300,bonusPence:300,createdAt:Date.now(),expiresAt:Date.now()+86400000});
  const afterRefund=await bookings.invoiceData.handler(ctx,{bookingId:booking._id,key:process.env.INVOICE_SECRET});
  assert.equal(afterRefund.accountCreditIssued,13,"Invoice uses the cancellation receipt, not a separate operation-credit restoration");
  assert.equal(afterRefund.accountCreditBonus,3);
  const legacyAccount=put("accounts",{email:"legacy-invoice@example.invalid",normalizedEmail:"legacy-invoice@example.invalid",emailVerifiedAt:Date.now()});
  put("normalized_account_email_migrations",{key:"accounts-v1",complete:true});
  const legacy=put("bookings",{...booking,_id:"legacy-credit-invoice",accountId:undefined,guestEmail:legacyAccount.email,invoiceSnapshot:undefined});
  const legacyCredit=put("credits",{accountId:legacyAccount._id,bookingId:legacy._id,amount:12,remaining:12,status:"active"});
  put("credit_issues",{requestId:`rental-cancellation-${legacy._id}`,bookingId:legacy._id,accountId:legacyAccount._id,creditId:legacyCredit._id,amountPence:1200,createdAt:Date.now(),expiresAt:Date.now()+86400000});
  assert.equal((await bookings.invoiceData.handler(ctx,{bookingId:legacy._id,key:process.env.INVOICE_SECRET})).accountCreditIssued,12,"A uniquely verified legacy owner retains its own cancellation receipt");
  const unowned=put("bookings",{...legacy,_id:"unowned-credit-invoice",guestEmail:"unowned@example.invalid",creditIssuedId:legacyCredit._id});
  put("credit_issues",{requestId:`rental-cancellation-${unowned._id}`,bookingId:unowned._id,accountId:legacyAccount._id,creditId:legacyCredit._id,amountPence:9900,createdAt:Date.now(),expiresAt:Date.now()+86400000});
  assert.equal((await bookings.invoiceData.handler(ctx,{bookingId:unowned._id,key:process.env.INVOICE_SECRET})).accountCreditIssued,0,"An unresolved legacy owner cannot expose an unproven receipt or credit");
  for(const [table,status,extra] of [["rental_additions","applied",{}],["rental_item_swaps","applied",{}],["rental_delivery_quotes","paid",{}],["booking_change_requests","approved",{}],["rental_item_swaps","review",{stockAppliedAt:1}]]){
    const changed=put("bookings",{...legacy,_id:`changed-${table}-${status}`,guestEmail:account.email,accountId:account._id});
    put(table,{bookingId:changed._id,status,...extra});
    assert.equal(await bookings.invoiceData.handler(ctx,{bookingId:changed._id,key:process.env.INVOICE_SECRET}),null,`${table}: changed legacy rental must not be presented as its original invoice`);
    await assert.rejects(bookings.saveInitialInvoiceSnapshot.handler(ctx,{bookingId:changed._id,snapshot:serialized}),/original invoice needs review/);
    await assert.rejects(invoice.invoiceEmail.handler(ctx,{bookingId:changed._id,prepareOnly:true}),/original invoice is unavailable or needs review/);
  }
  const unchanged=put("bookings",{...legacy,_id:"pending-change-invoice",guestEmail:account.email,accountId:account._id});
  put("rental_additions",{bookingId:unchanged._id,status:"awaiting_payment"});
  assert.ok(await bookings.invoiceData.handler(ctx,{bookingId:unchanged._id,key:process.env.INVOICE_SECRET}),"An unapplied request does not prevent issuing an unchanged invoice");
  assert.equal(afterRefund.rentalRefunded,15,"A later successful refund is visible beside the immutable original invoice");
  assert.deepEqual(afterRefund.rentalRefunds,[{reference:`DBC-R-${String(refund._id).slice(-8).toUpperCase()}`,amount:15,status:"succeeded",reason:"Rental adjustment"}],"The refreshed invoice includes the settled refund line and stable reference");
  assert.equal(afterRefund.lineItems[0].title,"Sony FX3","Refund reconciliation does not rewrite original invoice items");
  assert.equal(afterRefund.total,80,"Refund reconciliation preserves the original paid invoice total");

  const altered={...booking.invoiceSnapshot,total:999,lineItems:[{...line,title:"Forged invoice line"}]};
  const replay=await bookings.saveInitialInvoiceSnapshot.handler(ctx,{bookingId:booking._id,snapshot:altered});
  assert.equal(replay.total,80,"A later snapshot request cannot overwrite the first issued invoice");
  assert.equal(booking.invoiceSnapshot.lineItems[0].title,"Sony FX3");

  const signedOneWay = {
    format: 1, version: "fixture", acceptedAt: Date.now(), signer: account.name,
    documents: [{ kind: "terms", version: "fixture", text: { sections: [] } }],
    particulars: { timeZone: "Europe/London", lineItems: [line], deliveryLegs: "one_way" },
  };
  const delivered = put("bookings", {
    ...booking, _id: "one-way-invoice", invoiceSnapshot: undefined, lineItems: [line],
    subtotal: 80, deliveryFee: 18, total: 98, fulfilment: "delivery", deliveryLegs: "one_way",
    agreementSnapshot: JSON.stringify(signedOneWay),
  });
  const deliveryInvoiceArgs = { bookingId: delivered._id, key: process.env.INVOICE_SECRET };
  const oneWay = await bookings.invoiceData.handler(ctx, deliveryInvoiceArgs);
  assert.equal(oneWay.deliveryLegs, "one_way", "The first-issue PDF payload keeps the original one-way option");
  assert.equal(initialInvoiceSnapshot(delivered).deliveryLegs, "one_way", "Pre-adjustment invoice freezing also records the original option");
  await bookings.saveInitialInvoiceSnapshot.handler(ctx, {bookingId: delivered._id, snapshot: oneWay});
  await db.patch(delivered._id, {deliveryLegs: "round_trip", deliveryFee: 36, total: 116});
  const afterDeliveryChange = await bookings.invoiceData.handler(ctx, deliveryInvoiceArgs);
  assert.equal(afterDeliveryChange.deliveryLegs, "one_way", "A later courier change must not re-label the original invoice");
  assert.equal(afterDeliveryChange.deliveryFee, 18);
  assert.equal(afterDeliveryChange.total, 98);

  const oldSnapshot = {...oneWay};
  delete oldSnapshot.deliveryLegs;
  await db.patch(delivered._id, {invoiceSnapshot: oldSnapshot});
  assert.equal((await bookings.invoiceData.handler(ctx, deliveryInvoiceArgs)).deliveryLegs, "one_way", "Older invoices recover the original option from their signed agreement");
  global.fetch = async () => ({ok: false});
  try {
    const oneWayEmail = await invoice.invoiceEmail.handler(ctx, {bookingId: delivered._id, prepareOnly: true});
    assert.match(oneWayEmail.html, /One-way delivery/);
    assert.doesNotMatch(oneWayEmail.html, /Delivery (?:and|&amp;) collection/);
  } finally { global.fetch = originalFetch; }
  assert.equal(invoiceDeliveryLineItemLabel({deliveryLegs: "round_trip"}), "Delivery & collection");
  assert.equal(invoiceDeliveryLineItemLabel({}), "Delivery", "Legacy invoices with no proof use a neutral courier label");

  delete process.env.INVOICE_SECRET;
  console.log("PASS invoice first-issue snapshot: immutable original lines and total, live refund settlement overlay, immutable replay; synthetic data only.");
})().catch(error=>{delete process.env.INVOICE_SECRET;console.error(error);process.exitCode=1;});
