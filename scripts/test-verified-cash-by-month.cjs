const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "verified-cash-fixture";
const { verifiedCashByMonth, verifiedCashPage } = load("convex/analytics.ts");
const { forRmv2SyncBooking } = load("convex/rmv2_sync.ts");
const ctx = { db };
const token = process.env.ADMIN_TOKEN;
const now = Date.UTC(2025, 11, 12);
const juneLondonBoundary = Date.UTC(2025, 5, 30, 23, 15);
const november = Date.UTC(2025, 10, 30, 23, 55);
const december = Date.UTC(2025, 11, 1, 0, 5);
const may = Date.UTC(2025, 4, 8);
const receipt = (id, succeededAt, amountPence) => ({ eventId: `evt_${id}`, succeededAt, amountPence, currency: "GBP", livemode: false });

function rental(id, cashPence, paidAt, depositPence = 0) {
  return put("bookings", {
    _creationTime: paidAt - 86400000, status: "confirmed", currency: "GBP",
    guestEmail: "fixture@example.invalid", lineItems: [], total: (cashPence + depositPence) / 100,
    checkoutPaymentStatus: "paid", checkoutPaymentCurrency: "GBP", checkoutPaymentAmountPence: cashPence + depositPence,
    checkoutPaidAt: paidAt, depositAmount: depositPence / 100,
    stripeCheckoutSessionId: `cs_${id}`, stripePaymentIntentId: `pi_${id}`,
  });
}

function original(booking, id, date) {
  put("rental_checkout_payment_receipts", {
    ...receipt(id, date, booking.checkoutPaymentAmountPence),
    bookingId: booking._id, sessionId: booking.stripeCheckoutSessionId, paymentIntentId: booking.stripePaymentIntentId,
  });
}

function refund(booking, id, pence, date) {
  const entry = {
    paymentIntentId: booking.stripePaymentIntentId, amountPence: pence,
    status: "succeeded", stripeRefundId: `re_${id}`,
  };
  put("rental_refunds", { bookingId: booking._id, status: "succeeded", amountPence: pence, allocations: [entry], parts: [entry] });
  put("rental_refund_success_receipts", {
    ...receipt(id, date, pence), bookingId: booking._id,
    refundId: entry.stripeRefundId, paymentIntentId: entry.paymentIntentId,
  });
}

const mixed = rental("november", 10000, december, 5000);
original(mixed, "november", november);
mixed.depositAmount += 2;
const addOn = put("rental_additions", {
  bookingId: mixed._id, status: "applied", lineTotal: 5, securityCharge: 2,
  sessionId: "cs_december_addon", paymentIntentId: "pi_december_addon", cardDuePence: 700, cardPaidPence: 700,
});
put("rental_addition_payment_receipts", {
  ...receipt("december_addon", december, 700), additionId: addOn._id, bookingId: mixed._id,
  sessionId: addOn.sessionId, paymentIntentId: addOn.paymentIntentId,
});
refund(mixed, "december_refund", 1500, december);
const older = rental("may", 2000, may);
original(older, "may", may);
refund(older, "older_refund", 1000, december);
const olderDelivery = rental("older_delivery", 5000, may);
original(olderDelivery, "older_delivery", may);
const deliveryAccount = put("accounts", { email: olderDelivery.guestEmail });
olderDelivery.accountId = deliveryAccount._id;
const delivery = put("rental_delivery_quotes", {
  bookingId: olderDelivery._id, accountId: deliveryAccount._id, deliveryLegs: "one_way",
  status: "paid", amountPence: 1200, cardDuePence: 1200,
  cardPaidPence: 1200, creditAppliedPence: 0,
  checkoutSessionId: "cs_new_delivery", paymentIntentId: "pi_new_delivery",
});
put("rental_delivery_receipts", {
  bookingId: olderDelivery._id, accountId: deliveryAccount._id, quoteId: delivery._id,
  issuedAt: december, deliveryLegs: delivery.deliveryLegs, amountPence: 1200,
  cardPaidPence: 1200, creditAppliedPence: 0,
});
put("rental_operation_payment_receipts", {
  ...receipt("new_delivery", december, 1200), operation: "delivery", operationId: delivery._id,
  bookingId: olderDelivery._id, sessionId: delivery.checkoutSessionId, paymentIntentId: delivery.paymentIntentId,
});
const olderExtension = rental("older_extension", 10000, may);
original(olderExtension, "older_extension", may);
const extension = put("booking_change_requests", {
  bookingId: olderExtension._id, type: "extend", status: "applied", priceDelta: 50,
  cardDuePence: 4000, cardPaidPence: 4000, creditAppliedPence: 1000, settlementKind: "stripe",
  stripePaymentLinkId: "cs_new_extension", paymentIntentId: "pi_new_extension",
  paidAt: now,
});
put("rental_credit_reservations", {
  bookingId: olderExtension._id, operationType: "extension", operationId: extension._id,
  state: "consumed", amountPence: 1000,
});
put("rental_operation_payment_receipts", {
  ...receipt("new_extension", december, 4000), operation: "extension", operationId: extension._id,
  bookingId: olderExtension._id, sessionId: extension.stripePaymentLinkId, paymentIntentId: extension.paymentIntentId,
});
const summer = rental("london_boundary", 4000, juneLondonBoundary);
original(summer, "london_boundary", juneLondonBoundary);
rental("undated", 3000, december);
refund(summer, "after_report_cutoff", 100, now + 3_600_000);

(async () => {
  assert.deepEqual(await verifiedCashByMonth.handler(ctx, { token: "foreign", now }), { authorized: false });
  const before = JSON.stringify([...tables]);
  const report = await verifiedCashByMonth.handler(ctx, { token, now });
  const month = at => report.months.find(row => row.at === at);
  assert.equal(report.checkedBookings, 6, "New refund, delivery and extension receipts bring old bookings into the reporting window");
  assert.equal(report.incompleteBookings, 0);
  assert.equal(report.truncated, false);
  assert.deepEqual(report.undated, { count: 1, receivedPence: 3000, refundedPence: 0 });
  assert.deepEqual(month(Date.UTC(2025, 6, 1)), {
    at: Date.UTC(2025, 6, 1), receivedPence: 4000, refundedPence: 0, cashPence: 4000, count: 1,
  }, "June 30 at 23:15 UTC is July in London");
  assert.equal(month(Date.UTC(2025, 10, 1)).cashPence, 10000);
  assert.deepEqual(month(Date.UTC(2025, 11, 1)), {
    at: Date.UTC(2025, 11, 1), receivedPence: 5700, refundedPence: 2500, cashPence: 3200, count: 5,
  });
  assert(!JSON.stringify(report).includes("pi_") && !JSON.stringify(report).includes("fixture@example.invalid"));
  const projection = await forRmv2SyncBooking.handler(ctx, { token, bookingId: mixed._id });
  assert.deepEqual(projection.rentalRevenue, { version: 1, currency: "GBP", complete: true, cashPence: 9000, creditPence: 0 });
  assert.deepEqual(projection.rentalCashTiming, {
    version: 1, currency: "GBP",
    dated: [
      { date: "2025-11-30", receivedPence: 10000, refundedPence: 0, count: 1 },
      { date: "2025-12-01", receivedPence: 500, refundedPence: 1500, count: 2 },
    ],
    undated: { receivedPence: 0, refundedPence: 0, count: 0 },
  });
  assert(!JSON.stringify(projection.rentalCashTiming).includes("pi_"));
  const extended = await forRmv2SyncBooking.handler(ctx, { token, bookingId: olderExtension._id });
  assert.deepEqual(extended.rentalRevenue, { version: 1, currency: "GBP", complete: true, cashPence: 14000, creditPence: 1000 });
  assert.deepEqual(extended.rentalCashTiming, {
    version: 1, currency: "GBP",
    dated: [
      { date: "2025-05-08", receivedPence: 10000, refundedPence: 0, count: 1 },
      { date: "2025-12-01", receivedPence: 4000, refundedPence: 0, count: 1 },
    ],
    undated: { receivedPence: 0, refundedPence: 0, count: 0 },
  });
  { let cursor = null, pages = [];
  do {
    const page = await verifiedCashPage.handler(ctx, { token, now, paginationOpts: { cursor, numItems: 2 } });
    pages.push(...page.page);
    cursor = page.isDone ? null : page.continueCursor;
  } while (cursor !== null);
  const oldRow = pages.find(row => row.bookingAttribution?.date === '2025-05-08' && row.creditAttribution?.pence === 1000);
  assert.deepEqual(oldRow?.bookingAttribution, { date: '2025-05-08', cashPence: 14000, creditPence: 1000 }, 'Older booking retains its attributed cash and separate credit across pages');
  assert.deepEqual(oldRow?.creditAttribution, { date: '2025-05-08', pence: 1000 }); }
  assert.equal(JSON.stringify([...tables]), before);
  // An old refund may only have a verified Stripe balance transaction after
  // its webhook event is no longer available for backfill.
  const backfilled = rental("balance_only", 5000, may);
  original(backfilled, "balance_only", may);
  const refundPart = { paymentIntentId: backfilled.stripePaymentIntentId, amountPence: 1000, status: "succeeded", stripeRefundId: "re_balance_only" };
  put("rental_refunds", { bookingId: backfilled._id, status: "succeeded", amountPence: 1000, allocations: [refundPart], parts: [refundPart] });
  put("rental_provider_balance_receipts", {
    bookingId: backfilled._id, kind: "refund", paymentIntentId: backfilled.stripePaymentIntentId,
    sourceId: "re_balance_only", transactionId: "txn_balance_only", occurredAt: december - 5_000,
    amountPence: 1000, currency: "GBP", livemode: false,
  });
  const backfilledReport = await verifiedCashByMonth.handler(ctx, { token, now });
  assert.equal(backfilledReport.checkedBookings, report.checkedBookings + 1);
  assert.equal(backfilledReport.incompleteBookings, 0);
  assert.equal(backfilledReport.months.find(row => row.at === Date.UTC(2025, 11, 1)).refundedPence, 3500);
  assert.deepEqual(await verifiedCashPage.handler(ctx, { token: "foreign", now, paginationOpts: { numItems: 2, cursor: null } }),
    { page: [], isDone: true, continueCursor: "" });
  let cursor = null, all = [];
  for (let i = 0; i < 20; i++) {
    const page = await verifiedCashPage.handler(ctx, { token, now, paginationOpts: { numItems: 2, cursor } });
    all.push(...page.page);
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  assert.equal(all.length, 7, "Each booking appears exactly once across pages");
  assert.equal(all.reduce((sum, row) => sum + (row.timing?.dated.reduce((n, d) => n + d.refundedPence, 0) ?? 0), 0), 3500);
  await assert.rejects(() => verifiedCashPage.handler(ctx, { token, now, paginationOpts: { numItems: 11, cursor: null } }));
  console.log("PASS verified monthly cash: London boundary, older refund, delivery and extension, November/December add-on, undated cash, privacy and Manager projection.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
