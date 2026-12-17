const assert = require("node:assert/strict");
const path = require("node:path");
const { build } = require("esbuild");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "scheduled-return-estimate-fixture";
process.env.STRIPE_SECRET_KEY = "sk_test_scheduled_return_estimate_fixture";
process.env.INVOICE_SECRET = "scheduled-return-estimate-invoice-secret";
process.env.APP_URL = "https://estimate.example.invalid";

class StripeFixture {
  paymentIntents = { retrieve: async () => { throw Error("No Stripe payment is expected for a clean return with no holds."); } };
}
setMock("stripe", { default: StripeFixture });

const rentalWindow = load("shared/rentalWindow.ts");
const checkout = load("convex/checkout.ts");
const bookings = load("convex/bookings.ts");
const inspections = load("convex/returnInspections.ts");
const admin = load("convex/adminAuth.ts");

const now = Date.now();
const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
const returnDay = today - 2 * 86400000;
const scheduledAt = rentalWindow.londonRentalInstant(returnDay, "20:00");

const booking = put("bookings", {
  status: "active", guestEmail: "estimate@example.invalid", returnTime: "20:00",
  stripePaymentIntentId: "pi_return_estimate_fixture",
  lineItems: [{ title: "Sony FX3", qty: 1, start: returnDay - 86400000, end: returnDay, returnTime: "20:00", lineTotal: 100 }],
  subtotal: 100, total: 100, depositAmount: 0, depositHoldAmount: 0,
});

const ctx = {
  db,
  scheduler: { runAfter: async () => {} },
  runQuery: async (ref, args) => {
    if (ref === "bookings.getForRefund") return bookings.getForRefund.handler(ctx, args);
    if (ref === "bookings.invoiceData") return bookings.invoiceData.handler(ctx, args);
    if (ref === "returnInspections.validate") return inspections.validate.handler(ctx, args);
    throw Error(`Unexpected query ${ref}`);
  },
  runMutation: async (ref, args) => {
    if (ref === "adminAuth.assertAdminInternal") return admin.assertAdminInternal.handler(ctx, args);
    if (ref.startsWith("bookings.")) return bookings[ref.split(".")[1]].handler(ctx, args);
    throw Error(`Unexpected mutation ${ref}`);
  },
};
let expectedPreviewBooking = booking._id;
let expectedPreviewEstimate = { source: "scheduled_return", scheduledAt };
global.fetch = async (url, options) => {
  assert.equal(url, `https://estimate.example.invalid/api/invoice/${expectedPreviewBooking}?phase=return-preview`);
  const body = JSON.parse(options.body);
  assert.deepEqual(body.statement.returnTimeEstimate, expectedPreviewEstimate);
  return new Response(Buffer.from("%PDF-1.7\nsynthetic preview"), { headers: { "content-type": "application/pdf" } });
};

async function renderSettlement(data) {
  const cwd = path.resolve(__dirname, "..");
  const { outputFiles } = await build({
    stdin: {
      contents: `import {createElement} from 'react';import{renderToStaticMarkup}from'react-dom/server';import{ReturnSettlementReview}from'./src/components/admin/ReturnSettlementReview';export const render=data=>renderToStaticMarkup(createElement(ReturnSettlementReview,{data,busy:false,enabled:true,onReview:()=>{}}));`,
      resolveDir: cwd,
    },
    bundle: true, platform: "node", format: "cjs", packages: "external", jsx: "automatic", write: false,
    loader: { ".module.css": "empty" },
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, module, module.exports);
  return module.exports.render(data);
}

(async () => {
  const estimate = rentalWindow.scheduledReturnEstimateAt(booking);
  assert.deepEqual(estimate, { source: "scheduled_return", scheduledAt });
  assert.equal(rentalWindow.scheduledReturnEstimateAt({
    returnTime: "20:00",
    lineItems: [{ end: returnDay, returnTime: "20:00" }, { end: returnDay + 86400000, returnTime: "20:00" }],
  }), null, "Different item return slots cannot be compressed into one estimate.");
  assert.equal(rentalWindow.scheduledReturnEstimateAt({
    lineItems: [{ end: returnDay }],
  }), null, "Date-only legacy rentals do not offer a precise-time estimate.");

  const args = {
    token: process.env.ADMIN_TOKEN, bookingId: booking._id,
    actualReturnedAt: scheduledAt, returnTimeEstimate: estimate,
    damageKept: 0, chargeLate: false,
    inspection: [{ key: "legacy:0:0", condition: "good", details: "", openCase: false }],
    sendReviewRequest: true,
  };
  const preview = await checkout.previewReturned.handler(ctx, args);
  assert.deepEqual(preview.statement.returnTimeEstimate, estimate, "The draft statement identifies the scheduled time and its provenance.");
  assert.match(preview.email.html, /estimated from the scheduled return slot/);
  const screen = await renderSettlement(preview);
  assert.match(screen, /data-testid="return-time-provenance"/);
  assert.match(screen, /Scheduled return time estimate/);
  await assert.rejects(() => checkout.previewReturned.handler(ctx, {
    ...args, actualReturnedAt: scheduledAt + 60000,
  }), /scheduled return estimate no longer matches/);

  await checkout.markReturned.handler(ctx, args);
  assert.deepEqual(booking.returnDecision.returnTimeEstimate, estimate, "The frozen admin decision preserves the estimate provenance.");
  assert.deepEqual(booking.returnStatement.returnTimeEstimate, estimate, "The final issued statement preserves the frozen estimate provenance.");
  assert.equal(booking.status, "returned");
  assert.equal(booking.returnStatement.lateAssessed, 0, "A clean return estimate does not introduce a late charge.");

  const partial = put("bookings", {
    status:"active", pickedUpAt:scheduledAt-86400000, guestEmail:"partial@example.invalid", returnTime:"20:00",
    stripePaymentIntentId:"pi_partial_return_estimate_fixture",
    lineItems:[
      {title:"Camera",lineInstanceId:"camera",qty:2,start:returnDay-86400000,end:returnDay,returnTime:"20:00",lineTotal:80,dailyRate:20,lateRateBasis:"unit-v1"},
      {title:"Uncollected lens",lineInstanceId:"lens",qty:1,start:returnDay-86400000,end:returnDay-86400000,returnTime:"19:00",lineTotal:50,dailyRate:50,lateRateBasis:"unit-v1"},
    ],
    subtotal:130,total:130,depositAmount:0,depositHoldAmount:0,
  });
  const unit=put("inventory_units",{name:"Camera body",quantityOwned:2});
  const lens=put("inventory_units",{name:"Lens",quantityOwned:1});
  partial.lineItems[0].listingId="fixture-camera-listing";
  partial.lineItems[1].listingId="fixture-lens-listing";
  for (const [index,line] of partial.lineItems.entries()) put("reservations",{
    bookingId:partial._id,status:"active",inventoryUnitId:(index?lens:unit)._id,listingId:line.listingId,
    lineInstanceId:line.lineInstanceId,qty:line.qty,...rentalWindow.rentalWindow(line),
  });
  const receipt=put("rental_handover_receipts",{bookingId:partial._id,items:[{lineInstanceId:"camera",quantity:1}]});
  const managerReturn = await inspections.context.handler(ctx, { token: args.token, bookingId: partial._id, actualReturnedAt: scheduledAt + 60000 });
  assert.deepEqual(managerReturn.scheduledReturnEstimate, estimate);
  assert.equal(managerReturn.lateQuote.amount, 20, "Manager displays only the verified collected camera fee");
  const partialArgs={...args,bookingId:partial._id,inspection:[{key:`${unit._id}:0`,condition:"good",details:"",openCase:false}]};
  expectedPreviewBooking=partial._id;
  const partialEstimate=await checkout.previewReturned.handler(ctx,partialArgs);
  assert.deepEqual(partialEstimate.statement.returnTimeEstimate,estimate,"The different clock on uncollected kit does not block the camera estimate.");
  expectedPreviewEstimate=undefined;
  const lateArgs={...partialArgs,actualReturnedAt:scheduledAt+60000,returnTimeEstimate:undefined,chargeLate:true,lateClaimReason:"Documented one-camera late return."};
  const latePreview=await checkout.previewReturned.handler(ctx,lateArgs);
  assert.equal(latePreview.statement.lateAssessed,20);
  assert.deepEqual(latePreview.statement.lateBreakdown,[{title:"Camera",days:1,dailyRate:20,amount:20}]);
  await db.patch(receipt._id,{items:[{lineInstanceId:"camera",quantity:2}]});
  await assert.rejects(checkout.markReturned.handler(ctx,{...lateArgs,expectedSnapshot:latePreview.snapshot}),/rental changed/i,
    "A custody change after review cannot settle a different amount.");
  assert.equal(partial.returnDecision,undefined);
  await db.patch(receipt._id,{items:[{lineInstanceId:"camera",quantity:1}]});
  const record = await bookings.getForRefund.handler(ctx,{bookingId:partial._id,includeControlsSnapshot:true});
  const serializedCustody=record.lateClaimCustody.map(({lineInstanceId,handedOver})=>({handedOver,lineInstanceId}));
  await bookings.beginReturnDecision.handler(ctx,{...lateArgs,expectedSnapshot:record.controlsSnapshot,lateClaimCustody:serializedCustody,ownerClaimAuthorizedAt:now});
  await assert.rejects(bookings.recordLateFee.handler(ctx,{bookingId:partial._id,actualReturnedAt:lateArgs.actualReturnedAt,amount:90,
    breakdown:[{title:"Camera",days:1,dailyRate:40,amount:40},{title:"Uncollected lens",days:1,dailyRate:50,amount:50}]}),/does not match the saved return decision/i);
  await bookings.recordLateFee.handler(ctx,{bookingId:partial._id,actualReturnedAt:lateArgs.actualReturnedAt,amount:20,breakdown:latePreview.statement.lateBreakdown});
  assert.equal(partial.returnStatement.lateAssessed,20,"Settlement uses the frozen collected rate.");
  await db.patch(partial._id,{status:"returned",lateFeeStatus:"notice_sent",lateFeeNoticeAt:now-8*86400000});
  assert.equal(await bookings.claimLateCharge.handler(ctx,{bookingId:partial._id}),true,"The scheduled retry validates against the same frozen quantity.");
  await db.patch(partial._id,{status:"active",returnDecision:undefined,returnStatement:undefined,actualReturnedAt:undefined,lateFeeStatus:undefined,lateFeeAmount:undefined});
  await checkout.markReturned.handler(ctx,{...partialArgs,expectedSnapshot:partialEstimate.snapshot});
  assert.deepEqual(partial.returnDecision.lateClaimCustody,[{lineInstanceId:"camera",handedOver:1},{lineInstanceId:"lens",handedOver:0}]);
  assert.equal(partial.returnStatement.lateAssessed,0);

  const invalidClock = put("bookings",{
    status:"active",guestEmail:"legacy-clock@example.invalid",stripePaymentIntentId:"pi_legacy_clock_return_fixture",
    returnTime:"old-format",lineItems:[{title:"Legacy camera",qty:1,start:returnDay-86400000,end:returnDay,lineTotal:100}],
    subtotal:100,total:100,depositAmount:0,depositHoldAmount:0,
  });
  expectedPreviewBooking=invalidClock._id;
  const invalidClockArgs={...args,bookingId:invalidClock._id,actualReturnedAt:scheduledAt+60000,returnTimeEstimate:undefined};
  await assert.rejects(checkout.previewReturned.handler(ctx,{...invalidClockArgs,chargeLate:true,lateClaimReason:"Documented alleged late return."}),/late rate needs reconciliation|invalid agreed return time/i);
  const noChargePreview=await checkout.previewReturned.handler(ctx,invalidClockArgs);
  assert.equal(noChargePreview.statement.lateAssessed,0,"An invalid historical scheduled clock cannot block a zero-charge physical return.");
  assert.equal(noChargePreview.statement.returnTimeEstimate,undefined);
  await checkout.markReturned.handler(ctx,{...invalidClockArgs,expectedSnapshot:noChargePreview.snapshot});
  assert.equal(invalidClock.status,"returned");
  assert.equal(invalidClock.returnStatement.lateAssessed,0);

  console.log("PASS scheduled return estimate: only one exact shared London slot can be selected; server validates it, freezes source and timestamp, labels the statement/email as estimated, and a clean return adds no claim.");
})().catch(error => { console.error(error); process.exitCode = 1; });
