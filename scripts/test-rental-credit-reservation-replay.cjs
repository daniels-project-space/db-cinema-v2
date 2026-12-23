const assert = require("node:assert/strict");
const { load, db, put, tables } = require("./lib/rentalTestHarness.cjs");
const funding = load("convex/lib/rentalCreditFunding.ts");
const checkoutCredit = load("convex/lib/checkoutCredit.ts");
const ledger = load("convex/lib/creditLedger.ts");
const paymentSources = load("convex/lib/rentalPaymentSources.ts");
const { bookingRentalRevenueBreakdown } = load("convex/lib/rentalRevenue.ts");

const account = put("accounts", { email: "credit-replay@example.invalid" });
const booking = put("bookings", { accountId: account._id, status: "confirmed" });
const credit = put("credits", {
  accountId: account._id,
  amount: 30,
  remaining: 30,
  currency: "GBP",
  kind: "refund",
  reason: "rental_refund:fixture",
  status: "active",
  createdAt: Date.now(),
  expiresAt: Date.now() + 86400000,
});
const scheduled = [];
const scheduler = { runAfter: async (...args) => scheduled.push(args) };
const ctx = { db, scheduler };
const originalNormalizeId = db.normalizeId;
db.normalizeId = (table, id) => originalNormalizeId(table, id) ?? ((tables.get(table) ?? []).some(row => row._id === id) ? id : null);
function bindOperation(reservation) {
  const table = { addition: "rental_additions", extension: "booking_change_requests", delivery: "rental_delivery_quotes", swap: "rental_item_swaps" }[reservation.operationType];
  const activeField = { addition: "activeAdditionId", extension: "activeExtensionId", delivery: "activeDeliveryQuoteId", swap: "activeItemSwapId" }[reservation.operationType];
  tables.get("bookings").find(row=>row._id===reservation.bookingId)[activeField]=reservation.operationId;
  const eligible=reservation.amountPence/100;
  const fields = { _id: reservation.operationId, bookingId: reservation.bookingId, ...(reservation.operationType === "addition" ? { customerAccountId: reservation.accountId,lineTotal:eligible } : { accountId: reservation.accountId }), ...(reservation.operationType === "extension" ? { type: "extend", useAccountCredit: true,priceDelta:eligible } : { creditOptIn: true }), ...(reservation.operationType==="delivery"?{amountPence:reservation.amountPence}:{}),...(reservation.operationType==="swap"?{quote:{deltaPence:reservation.amountPence}}:{}), creditReservationId: reservation._id, creditAppliedPence: reservation.amountPence };
  const existing=(tables.get(table)??[]).find(row=>row._id===reservation.operationId);
  return existing ? Object.assign(existing,fields) : put(table,fields);
}

(async () => {
  // Releasing a reservation can reconcile frozen credit. A stale booking or
  // substituted source must never release or mutate another account's funds.
  {
    const owner=put("accounts",{email:"release-owner@example.invalid"});
    const other=put("accounts",{email:"release-other@example.invalid"});
    const rental=put("bookings",{accountId:owner._id,status:"confirmed"});
    const source=put("credits",{accountId:owner._id,amount:10,remaining:10,currency:"GBP",kind:"refund",status:"active",createdAt:Date.now(),expiresAt:Date.now()+86400000});
    const operation=put("rental_additions",{bookingId:rental._id,customerAccountId:owner._id,creditOptIn:true,creditAppliedPence:500});
    const reserved=put("rental_credit_reservations",{accountId:owner._id,bookingId:rental._id,operationType:"addition",operationId:String(operation._id),state:"reserved",amountPence:500,allocations:[{creditId:source._id,amountPence:500,kind:"refund"}],createdAt:Date.now(),updatedAt:Date.now()});
    operation.creditReservationId=reserved._id;
    rental.accountId=other._id;
    await assert.rejects(funding.releaseRentalCredit(ctx,"addition",String(operation._id)),/no longer belongs/);
    assert.equal(reserved.state,"reserved"); assert.equal(source.remaining,10);
    rental.accountId=owner._id;
    source.accountId=other._id;
    await assert.rejects(funding.releaseRentalCredit(ctx,"addition",String(operation._id)),/original account-credit source/);
    assert.equal(reserved.state,"reserved"); assert.equal(source.remaining,10);
    source.accountId=owner._id; source.kind="earned";
    await assert.rejects(funding.releaseRentalCredit(ctx,"addition",String(operation._id)),/original account-credit source/);
    assert.equal(reserved.state,"reserved");
    source.kind="refund";
    assert.equal(await funding.releaseRentalCredit(ctx,"addition",String(operation._id)),true);
    assert.equal(reserved.state,"released");
    assert.equal(await funding.releaseRentalCredit(ctx,"addition",String(operation._id)),false,"release replay is a no-op");
    for (const row of [reserved,operation,source,rental,owner,other]) await db.delete(row._id);
  }
  for(const [operationType,table,price] of [
    ["addition","rental_additions",{lineTotal:5,securityCharge:20}],
    ["extension","booking_change_requests",{type:"extend",priceDelta:5}],
    ["delivery","rental_delivery_quotes",{amountPence:500}],
    ["swap","rental_item_swaps",{quote:{deltaPence:500}}],
  ]) {
    const operationId=`overfund-${operationType}`;
    put(table,{_id:operationId,bookingId:booking._id,...price});
    await assert.rejects(funding.reserveRentalCredit(ctx,{accountId:account._id,bookingId:booking._id,operationType,operationId,requestedPence:501}),/cannot exceed/i,`${operationType} cannot reserve more than the eligible discounted charge`);
    assert.equal((tables.get("rental_credit_reservations")??[]).length,0,`${operationType} cannot lock any credit on an excessive request`);
    for(const [field,value] of [["status","cancelled"],["status","returned"],["cancellationDecision",{}],["returnDecision",{}]]) {
      const previous=booking[field];booking[field]=value;
      await assert.rejects(funding.reserveRentalCredit(ctx,{accountId:account._id,bookingId:booking._id,operationType,operationId,requestedPence:500}),/cannot start/i,`${operationType}: a closed or closing rental cannot reserve new credit`);
      booking[field]=previous;
    }
    account.blockedAt=Date.now();
    await assert.rejects(funding.reserveRentalCredit(ctx,{accountId:account._id,bookingId:booking._id,operationType,operationId,requestedPence:500}),/cannot start/i,`${operationType}: a restricted account cannot reserve new credit`);
    delete account.blockedAt;
    assert.equal((tables.get("rental_credit_reservations")??[]).length,0,`${operationType}: rejected lifecycle creates no reservation`);
  }
  assert.equal(credit.remaining,30,"invalid reservations cannot change wallet balances");
  const futureAccount=put("accounts",{email:"future-credit@example.invalid"}),futureBooking=put("bookings",{accountId:futureAccount._id,status:"confirmed"});
  const futureCredit=put("credits",{accountId:futureAccount._id,amount:5,remaining:5,currency:"GBP",kind:"earned",status:"active",createdAt:Date.now()+3600000,expiresAt:Date.now()+7200000});
  put("rental_additions",{_id:"future-credit-fixture",bookingId:futureBooking._id,lineTotal:5});
  assert.equal((await checkoutCredit.availableCreditRows(ctx,futureAccount._id)).length,0,"a future-issued source is not available for reservation");
  await assert.rejects(funding.reserveRentalCredit(ctx,{accountId:futureAccount._id,bookingId:futureBooking._id,operationType:"addition",operationId:"future-credit-fixture",requestedPence:500}),/No account credit/);
  assert.equal(futureCredit.remaining,5);
  await db.delete(futureCredit._id);
  put("rental_additions",{_id:"addition-replay-fixture",bookingId:booking._id,lineTotal:80});
  const reservation = await funding.reserveRentalCredit(ctx, {
    accountId: account._id,
    bookingId: booking._id,
    operationType: "addition",
    operationId: "addition-replay-fixture",
    requestedPence: 8000,
  });
  assert.equal(reservation.requestedPence, 8000);
  assert.equal(reservation.bindingProtocol,1);
  bindOperation(reservation).lineTotal=80;
  assert.equal(reservation.amountPence, 3000, "a request can reserve only the available portion of a discounted amount");
  assert.equal(credit.remaining, 30, "a reservation does not spend credit");
  assert.equal(booking.rmv2Revision, 1, "a new reservation invalidates the Manager revenue projection");
  assert.equal((tables.get("rental_chat_reminder_plans") ?? []).length, 0, "financial-only changes do not reset rental reminders");
  assert(!scheduled.some(([, target]) => target === "rentalChatReminders.recover"), "financial-only changes do not wake reminder recovery");
  assert.equal((await checkoutCredit.availableCreditRows(ctx, account._id))[0].availablePence, 0);

  const replay = await funding.reserveRentalCredit(ctx, {
    accountId: account._id,
    bookingId: booking._id,
    operationType: "addition",
    operationId: "addition-replay-fixture",
    requestedPence: 8000,
  });
  assert.equal(replay._id, reservation._id, "the same operation retry reuses its single reservation");
  assert.equal(booking.rmv2Revision, 1, "reservation replay does not enqueue another revision");
  booking.status="returned";account.blockedAt=Date.now();
  assert.equal((await funding.reserveRentalCredit(ctx,{accountId:account._id,bookingId:booking._id,operationType:"addition",operationId:"addition-replay-fixture",requestedPence:8000}))._id,reservation._id,"an existing reservation remains discoverable for reconciliation after closure or restriction");
  booking.status="confirmed";delete account.blockedAt;
  await assert.rejects(
    funding.reserveRentalCredit(ctx, {
      accountId: account._id,
      bookingId: booking._id,
      operationType: "addition",
      operationId: "addition-replay-fixture",
      requestedPence: 5000,
    }),
    /request changed/,
    "an idempotency key cannot be replayed with a different discounted amount",
  );
  assert.equal((tables.get("rental_credit_reservations") ?? []).length, 1);
  bindOperation(reservation);

  reservation.requestedPence = 2999;
  await assert.rejects(funding.consumeRentalCredit(ctx, "addition", "addition-replay-fixture"), /reconciliation/i, "a reservation cannot spend more credit than the requested amount");
  assert.equal(credit.remaining, 30, "an inconsistent requested amount cannot debit credit");
  reservation.requestedPence = 8000;

  const originalCreatedAt=credit.createdAt, originalExpiresAt=credit.expiresAt;
  credit.createdAt=reservation.createdAt+1;
  await assert.rejects(funding.consumeRentalCredit(ctx, "addition", "addition-replay-fixture"), /credit changed/i, "a source issued after reservation cannot fund it");
  credit.createdAt=originalCreatedAt;credit.expiresAt=reservation.createdAt;
  await assert.rejects(funding.consumeRentalCredit(ctx, "addition", "addition-replay-fixture"), /credit changed/i, "credit already expired at reservation cannot fund it");
  assert.equal(credit.remaining,30,"invalid source dates cannot debit credit");
  credit.expiresAt=originalExpiresAt;
  const originalReservationAt=reservation.createdAt;reservation.createdAt=Date.now()+3600000;
  await assert.rejects(funding.consumeRentalCredit(ctx, "addition", "addition-replay-fixture"), /credit changed/i, "a future reservation cannot authorize a credit debit");
  reservation.createdAt=originalReservationAt;

  account.membershipCreditDebtPence=-1;
  await assert.rejects(funding.consumeRentalCredit(ctx, "addition", "addition-replay-fixture"), /debt needs reconciliation/i, "invalid debt must not consume an otherwise valid reservation");
  assert.equal(credit.remaining,30);
  assert.equal(reservation.state,"reserved");
  delete account.membershipCreditDebtPence;

  const consumed = await funding.consumeRentalCredit(ctx, "addition", "addition-replay-fixture");
  assert.equal(consumed.amountPence, 3000);
  assert.equal(credit.remaining, 0);
  assert.equal(booking.rmv2Revision, 2, "consumption queues the updated projection");
  await funding.consumeRentalCredit(ctx, "addition", "addition-replay-fixture");
  assert.equal(booking.rmv2Revision, 2, "consumption replay does not enqueue another revision");
  assert.equal(credit.remaining, 0, "payment reconciliation replay cannot debit wallet credit twice");

  const restored = await funding.restoreRentalCredit(ctx, "addition", "addition-replay-fixture");
  assert.equal(restored.issuedPence, 3000);
  assert.equal(booking.rmv2Revision, 3, "restoration queues the updated projection");
  assert.equal((tables.get("credits") ?? []).reduce((sum, row) => sum + row.remaining, 0), 30);
  const restoredAgain = await funding.restoreRentalCredit(ctx, "addition", "addition-replay-fixture");
  assert.equal(restoredAgain.amountPence, 0);
  assert.equal(booking.rmv2Revision, 3, "restoration replay does not enqueue another revision");
  assert(scheduled.some(([, target, args]) => target === "rmv2_webhook.push" && args.bookingId === booking._id));
  assert.equal((tables.get("credits") ?? []).length, 2, "refund reconciliation does not issue duplicate credit");

  const releaseAccount = put("accounts", { email: "release-revenue@example.invalid" });
  const releaseBooking = put("bookings", { accountId: releaseAccount._id, status: "confirmed", total: 10, depositAmount: 0, checkoutPaymentStatus: "paid", checkoutPaymentCurrency: "GBP", checkoutPaymentAmountPence: 1000, stripePaymentIntentId: "pi_release_fixture" });
  put("credits", { accountId: releaseAccount._id, amount: 5, remaining: 5, currency: "GBP", kind: "refund", status: "active", createdAt: Date.now(), expiresAt: Date.now() + 86400000 });
  put("rental_additions", { _id: "release-revenue-fixture", bookingId: releaseBooking._id,lineTotal:5 });
  assert.deepEqual(await bookingRentalRevenueBreakdown(ctx, releaseBooking), { complete: true, cashPence: 1000, creditPence: 0 });
  const releaseReservation = await funding.reserveRentalCredit(ctx, { accountId: releaseAccount._id, bookingId: releaseBooking._id, operationType: "addition", operationId: "release-revenue-fixture", requestedPence: 500 });
  bindOperation(releaseReservation);
  assert.equal(releaseBooking.rmv2Revision, 1);
  assert.equal((await bookingRentalRevenueBreakdown(ctx, releaseBooking)).complete, false, "a reserved but unapplied operation cannot publish a complete revenue fact");
  await funding.releaseRentalCredit(ctx, "addition", "release-revenue-fixture");
  assert.equal(releaseBooking.rmv2Revision, 2, "release queues the resolved revenue projection");
  assert.deepEqual(await bookingRentalRevenueBreakdown(ctx, releaseBooking), { complete: true, cashPence: 1000, creditPence: 0 });
  await funding.releaseRentalCredit(ctx, "addition", "release-revenue-fixture");
  assert.equal(releaseBooking.rmv2Revision, 2, "release replay does not enqueue another revision");

  const splitAccount = put("accounts", { email: "credit-partial-restore@example.invalid" });
  const splitBooking = put("bookings", { accountId: splitAccount._id, status: "confirmed" });
  const earlierCredit = put("credits", {
    accountId: splitAccount._id, amount: 30, remaining: 30, currency: "GBP", kind: "refund",
    reason: "rental_refund:partial-fixture", status: "active", createdAt: Date.now()-100, expiresAt: Date.now() + 86400000,
  });
  const laterCredit = put("credits", {
    accountId: splitAccount._id, amount: 20, remaining: 20, currency: "GBP", kind: "earned",
    reason: "earned_credit", status: "active", createdAt: Date.now()-50, expiresAt: Date.now() + 2 * 86400000,
  });
  put("booking_change_requests",{_id:"partial-restore-fixture",bookingId:splitBooking._id,type:"extend",priceDelta:50});
  const splitReservation = await funding.reserveRentalCredit(ctx, {
    accountId: splitAccount._id, bookingId: splitBooking._id, operationType: "extension",
    operationId: "partial-restore-fixture", requestedPence: 5000,
  });
  assert.deepEqual(splitReservation.allocations.map(row => row.amountPence), [3000, 2000]);
  bindOperation(splitReservation);
  await funding.consumeRentalCredit(ctx, "extension", "partial-restore-fixture");
  const partial = await funding.restoreRentalCredit(ctx, "extension", "partial-restore-fixture", 2000);
  assert.equal(partial.issuedPence, 2000, "a partial cancellation restores only the requested tender portion");
  const samePartial = await funding.restoreRentalCredit(ctx, "extension", "partial-restore-fixture", 2000);
  assert.equal(samePartial.issuedPence, 0, "replaying a partial restoration does not duplicate the credit issue");
  const increasedPartial = await funding.restoreRentalCredit(ctx, "extension", "partial-restore-fixture", 4000);
  assert.equal(increasedPartial.amountPence, 2000, "increasing the refund restores only the new increment");
  assert.equal(increasedPartial.issuedPence, 2000);
  assert.equal((await db.get(splitReservation._id)).restoredPence, 4000);
  assert.equal((await db.get(earlierCredit._id)).remaining, 0, "restores preserve the original source allocation order");
  assert.equal((await db.get(laterCredit._id)).remaining, 0);
  const fullSplitRestore = await funding.restoreRentalCredit(ctx, "extension", "partial-restore-fixture");
  assert.equal(fullSplitRestore.issuedPence, 1000, "the final refund restores the remaining tender only");
  assert.equal((await db.get(splitReservation._id)).state, "restored");
  assert.equal((await db.get(splitReservation._id)).restoredPence, 5000);
  for (const invalid of [-1, 5001, 1.5, NaN, Infinity]) {
    await assert.rejects(funding.restoreRentalCredit(ctx, "extension", "partial-restore-fixture", invalid), /restoration amount is invalid/, `completed restoration rejects ${invalid}`);
  }
  for (const operationType of ["addition", "extension", "delivery", "swap"]) {
    const operationId = `completed-restore-${operationType}`;
    const reservation = put("rental_credit_reservations", {
      accountId: splitAccount._id, bookingId: splitBooking._id, operationType, operationId,
      state: "restored", amountPence: 3000, allocations: [{ creditId: earlierCredit._id, amountPence: 3000, kind: "refund" }],
      restoredPence: 3000, restoredAllocations: [{ creditId: earlierCredit._id, amountPence: 3000 }], createdAt: Date.now(), updatedAt: Date.now(),
    });
    bindOperation(reservation);
    await assert.rejects(funding.restoreRentalCredit(ctx, operationType, operationId, 3001), /restoration amount is invalid/, `${operationType}: excess refund is never reported as a successful replay`);
    assert.equal((await funding.restoreRentalCredit(ctx, operationType, operationId, 3000)).already, true);
  }

  const debtAccount=put('accounts',{email:'multi-source-debt@example.invalid',membershipCreditDebtPence:100});
  const debtBooking=put('bookings',{accountId:debtAccount._id,status:'confirmed'});
  const debtFirst=put('credits',{accountId:debtAccount._id,remaining:5,amount:5,status:'active',kind:'earned',revokedPendingPence:500,createdAt:Date.now(),expiresAt:Date.now()+86400000});
  const debtSecond=put('credits',{accountId:debtAccount._id,remaining:7,amount:7,status:'active',kind:'earned',revokedPendingPence:700,createdAt:Date.now(),expiresAt:Date.now()+86400000});
  const debtReservation=put('rental_credit_reservations',{accountId:debtAccount._id,bookingId:debtBooking._id,operationType:'extension',operationId:'multiple-reversed-sources',state:'reserved',amountPence:1200,allocations:[{creditId:debtFirst._id,amountPence:500,kind:'earned'},{creditId:debtSecond._id,amountPence:700,kind:'earned'}],createdAt:Date.now(),updatedAt:Date.now()});
  bindOperation(debtReservation);
  const snapshotDb={...db,get:async id=>{const record=await db.get(id);return record?structuredClone(record):record}};
  await funding.consumeRentalCredit({db:snapshotDb,scheduler},'extension','multiple-reversed-sources');
  assert.equal(debtAccount.membershipCreditDebtPence,1300,'all reversed allocation debts are accumulated from a snapshot read');
  await funding.consumeRentalCredit({db:snapshotDb,scheduler},'extension','multiple-reversed-sources');assert.equal(debtAccount.membershipCreditDebtPence,1300);

  for (const operationType of ['addition','extension','delivery','swap']) {
    const linkedAccount=put('accounts',{email:`missing-grant-${operationType}@example.invalid`});
    const linkedBooking=put('bookings',{accountId:linkedAccount._id,status:'confirmed'});
    const grant=put('membership_credit_grants',{accountId:linkedAccount._id,invoiceId:`invoice-${operationType}`,revokedPence:0});
    const linkedCredit=put('credits',{accountId:linkedAccount._id,remaining:0,amount:5,status:'spent',kind:'earned',currency:'GBP',membershipGrantId:grant._id,membershipInvoiceId:grant.invoiceId,expiresAt:Date.now()+86400000});
    const linkedReservation=put('rental_credit_reservations',{accountId:linkedAccount._id,bookingId:linkedBooking._id,operationType,operationId:`grant-restore-${operationType}`,state:'consumed',amountPence:500,allocations:[{creditId:linkedCredit._id,amountPence:500,kind:'earned',membershipGrantId:grant._id,membershipInvoiceId:grant.invoiceId}],createdAt:Date.now(),updatedAt:Date.now()});
    bindOperation(linkedReservation);
    for (const problem of ['missing','wrong-account','wrong-invoice']) {
      const invalidDb={...db,get:async id=>id===grant._id?(problem==='missing'?null:{...grant,...(problem==='wrong-account'?{accountId:account._id}:{invoiceId:'other-invoice'})}):db.get(id)};
      await assert.rejects(funding.restoreRentalCredit({db:invalidDb},operationType,linkedReservation.operationId),/membership credit grant/,`${operationType}: ${problem} grant cannot issue restored credit`);
      assert.equal(linkedReservation.state,'consumed');
    }
    assert.equal((await funding.restoreRentalCredit(ctx,operationType,linkedReservation.operationId)).issuedPence,500);
  }

  for (const operationType of ['addition','extension','delivery','swap']) {
    for (const [reason,allocatedKind] of [['rental_refund:legacy','earned'],['promotion:legacy','refund']]) {
      const owner=put('accounts',{email:`legacy-kind-${operationType}-${allocatedKind}@example.invalid`});
      const rental=put('bookings',{accountId:owner._id,status:'confirmed'});
      const source=put('credits',{accountId:owner._id,amount:5,remaining:0,status:'spent',reason,createdAt:Date.now(),expiresAt:Date.now()+86400000});
      const operationId=`legacy-kind-${operationType}-${allocatedKind}`;
      const reservation=put('rental_credit_reservations',{accountId:owner._id,bookingId:rental._id,operationType,operationId,state:'consumed',amountPence:500,allocations:[{creditId:source._id,amountPence:500,kind:allocatedKind}],createdAt:Date.now(),updatedAt:Date.now()});
      bindOperation(reservation);
      await assert.rejects(funding.restoreRentalCredit(ctx,operationType,operationId),/original account-credit source/,`${operationType}: legacy source type must match the original allocation`);
      assert.equal(reservation.state,'consumed');
    }
  }

  const legacyId = await db.insert("rental_credit_reservations", {
    accountId: account._id,
    bookingId: booking._id,
    operationType: "delivery",
    operationId: "legacy-reservation-fixture",
    state: "reserved",
    amountPence: 100,
    allocations: [{ creditId: credit._id, amountPence: 100, kind: "refund" }],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });
  bindOperation(await db.get(legacyId)).amountPence=200;
  const legacyReplay = await funding.reserveRentalCredit(ctx, {
    accountId: account._id,
    bookingId: booking._id,
    operationType: "delivery",
    operationId: "legacy-reservation-fixture",
    requestedPence: 200,
  });
  assert.equal(legacyReplay._id, legacyId, "legacy reservations without an amount snapshot remain retryable");
  for (const [suffix, allocations, amountPence] of [
    ["negative", [{ creditId: "credits-invalid", amountPence: -100, kind: "refund" }], 100],
    ["mismatch", [{ creditId: "credits-invalid", amountPence: 100, kind: "refund" }], 200],
    ["duplicate", [{ creditId: "credits-invalid", amountPence: 100, kind: "refund" }, { creditId: "credits-invalid", amountPence: 100, kind: "refund" }], 200],
  ]) {
    const corruptedAccount = put("accounts", { email: `${suffix}@example.invalid` });
    const corruptedBooking = put("bookings", { accountId: corruptedAccount._id, status: "confirmed" });
    put("credits", { accountId: corruptedAccount._id, amount: 5, remaining: 5, kind: "refund", status: "active", expiresAt: Date.now() + 86400000 });
    const operationId = `corrupt-${suffix}`;
    bindOperation(put("rental_credit_reservations", { accountId: corruptedAccount._id, bookingId: corruptedBooking._id, operationType: "addition", operationId, state: "reserved", amountPence, allocations, createdAt: Date.now(), updatedAt: Date.now() }));
    await assert.rejects(checkoutCredit.availableCreditRows(ctx, corruptedAccount._id), /needs reconciliation/, `${suffix} reservation cannot inflate available credit`);
    await assert.rejects(funding.consumeRentalCredit(ctx, "addition", operationId), /needs reconciliation/, `${suffix} reservation cannot be consumed`);
    await assert.rejects(funding.reserveRentalCredit(ctx, { accountId: corruptedAccount._id, bookingId: corruptedBooking._id, operationType: "addition", operationId, requestedPence: amountPence }), /needs reconciliation/, `${suffix} reservation cannot be resumed`);
    await assert.rejects(funding.releaseRentalCredit(ctx, "addition", operationId), /needs reconciliation/, `${suffix} reservation cannot be released as if valid`);
  }
  const foreignOwner = put("accounts", { email: "foreign-credit@example.invalid" });
  const foreignCredit = put("credits", { accountId: foreignOwner._id, amount: 5, remaining: 5, kind: "refund", status: "active", expiresAt: Date.now() + 86400000 });
  const victim = put("accounts", { email: "reservation-owner@example.invalid" });
  const victimBooking = put("bookings", { accountId: victim._id, status: "confirmed" });
  put("credits", { accountId: victim._id, amount: 5, remaining: 5, kind: "refund", status: "active", expiresAt: Date.now() + 86400000 });
  bindOperation(put("rental_credit_reservations", { accountId: victim._id, bookingId: victimBooking._id, operationType: "addition", operationId: "foreign-source", state: "reserved", amountPence: 500, allocations: [{ creditId: foreignCredit._id, amountPence: 500, kind: "refund" }], createdAt: Date.now(), updatedAt: Date.now() }));
  await assert.rejects(checkoutCredit.availableCreditRows(ctx, victim._id), /needs reconciliation/, "A foreign credit source cannot inflate available balance");
  await assert.rejects(funding.consumeRentalCredit(ctx, "addition", "foreign-source"), /available credit changed/, "A foreign credit source cannot be spent");
  const kindOwner = put("accounts", { email: "kind-owner@example.invalid" });
  const kindBooking = put("bookings", { accountId: kindOwner._id, status: "confirmed" });
  const earnedSource = put("credits", { accountId: kindOwner._id, amount: 5, remaining: 5, kind: "earned", status: "active", expiresAt: Date.now() + 86400000 });
  bindOperation(put("rental_credit_reservations", { accountId: kindOwner._id, bookingId: kindBooking._id, operationType: "addition", operationId: "wrong-source-kind", state: "reserved", amountPence: 500, allocations: [{ creditId: earnedSource._id, amountPence: 500, kind: "refund" }], createdAt: Date.now(), updatedAt: Date.now() }));
  await assert.rejects(checkoutCredit.availableCreditRows(ctx, kindOwner._id), /needs reconciliation/, "A mismatched credit source kind cannot be presented as a valid reservation");
  await assert.rejects(funding.consumeRentalCredit(ctx, "addition", "wrong-source-kind"), /available credit changed/, "A mismatched credit source kind cannot be spent");
  assert.equal(earnedSource.remaining, 5);
  for (const [index, operationType] of ["addition", "extension", "delivery", "swap"].entries()) {
    const owner = put("accounts", { email: `invalid-restore-${index}@example.invalid` });
    const rental = put("bookings", { accountId: owner._id, status: "confirmed" });
    const source = put("credits", { accountId: owner._id, amount: 5, remaining: 0, kind: "refund", status: "spent", expiresAt: Date.now() + 86400000 });
    const operationId = `invalid-restoration-${index}`;
    const row = put("rental_credit_reservations", { accountId: owner._id, bookingId: rental._id, operationType, operationId, state: "consumed", amountPence: 500, restoredPence: 100, restoredAllocations: [], allocations: [{ creditId: source._id, amountPence: 500, kind: "refund" }], createdAt: Date.now(), updatedAt: Date.now() });
    await assert.rejects(funding.restoreRentalCredit(ctx, operationType, operationId, 500), /needs reconciliation/, `${operationType}: inconsistent restoration cannot issue credit`);
    await assert.rejects(paymentSources.rentalCreditSources(ctx, rental), /needs reconciliation/, `${operationType}: inconsistent restoration cannot fund a refund`);
    row.state = "restored";
    await assert.rejects(funding.restoreRentalCredit(ctx, operationType, operationId), /needs reconciliation/, `${operationType}: completed replay also verifies integrity`);
  }
  for (const [index, operationType] of ["addition", "extension", "delivery", "swap"].entries()) {
    for (const [state, restoredPence] of [["restored", 0], ["restored", 200], ["consumed", 500], ["reserved", 200], ["released", 200]]) {
      const owner = put("accounts", { email: `state-integrity-${index}-${state}-${restoredPence}@example.invalid` });
      const rental = put("bookings", { accountId: owner._id, status: "confirmed" });
      const source = put("credits", { accountId: owner._id, amount: 5, remaining: 0, kind: "refund", status: "spent", expiresAt: Date.now() + 86400000 });
      const operationId = `state-integrity-${index}-${state}-${restoredPence}`;
      bindOperation(put("rental_credit_reservations", { accountId: owner._id, bookingId: rental._id, operationType, operationId, state, amountPence: 500, restoredPence, restoredAllocations: restoredPence ? [{ creditId: source._id, amountPence: restoredPence }] : [], allocations: [{ creditId: source._id, amountPence: 500, kind: "refund" }], createdAt: Date.now(), updatedAt: Date.now() }));
      await assert.rejects(funding.restoreRentalCredit(ctx, operationType, operationId), /needs reconciliation/, `${operationType}: ${state} with ${restoredPence} restored must not report a successful refund`);
    }
  }
  for (const [index, operationType] of ["addition", "extension", "delivery", "swap"].entries()) {
    const owner = put("accounts", { email: `fractional-credit-${index}@example.invalid` });
    const rental = put("bookings", { accountId: owner._id, guestEmail: owner.email, status: "confirmed", creditApplied: 1, creditAllocations: [] });
    const source = put("credits", { accountId: owner._id, amount: 1, remaining: 0.999, kind: "refund", status: "active", createdAt: Date.now(), expiresAt: Date.now() + 86400000 });
    rental.creditAllocations = [{ creditId: source._id, amount: 1, kind: "refund" }];
    const operationId = `fractional-source-${index}`;
    bindOperation(put("rental_credit_reservations", { accountId: owner._id, bookingId: rental._id, operationType, operationId, state: "reserved", amountPence: 100, allocations: [{ creditId: source._id, amountPence: 100, kind: "refund" }], createdAt: Date.now(), updatedAt: Date.now() }));
    await assert.rejects(checkoutCredit.availableCreditRows(ctx, owner._id), /balance needs reconciliation/, `${operationType}: fractional source is not offered`);
    assert.equal(await checkoutCredit.checkoutCreditReadyForConfirmation(ctx, rental), false, `${operationType}: fractional source cannot confirm checkout`);
    await assert.rejects(funding.consumeRentalCredit(ctx, operationType, operationId), /balance needs reconciliation/, `${operationType}: fractional source cannot fund an operation`);
    assert.equal(source.remaining, 0.999, `${operationType}: rejected debit leaves the source unchanged`);
  }
  for (const source of [{remaining: 1, revokedPendingPence: 101}, {remaining: -0.01}, {remaining: NaN}, {remaining: 1, revokedPendingPence: 0.5}]) {
    assert.throws(() => ledger.usableCredit(source), /needs reconciliation/, "invalid ledger balances cannot be shown as usable");
    assert.throws(() => ledger.creditDebit(source, 0.01), /needs reconciliation/, "invalid ledger balances cannot be debited");
  }
  for (const operationType of ["addition", "extension", "delivery", "swap"]) {
    const table = { addition: "rental_additions", extension: "booking_change_requests", delivery: "rental_delivery_quotes", swap: "rental_item_swaps" }[operationType];
    const emptyOperation = put(table, { bookingId: booking._id, ...(operationType === "extension" ? { type: "extend" } : {}), creditAppliedPence: 0 });
    const emptyId = String(emptyOperation._id);
    assert.equal((await funding.consumeRentalCredit(ctx, operationType, emptyId)).amountPence, 0, `${operationType}: a genuine card-only operation has no credit to consume`);
    assert.equal(await funding.releaseRentalCredit(ctx, operationType, emptyId), false);
    assert.equal((await funding.restoreRentalCredit(ctx, operationType, emptyId)).amountPence, 0);
    assert.equal((await funding.restoreRentalCredit(ctx, operationType, emptyId, 0)).amountPence, 0);
    await assert.rejects(funding.restoreRentalCredit(ctx, operationType, emptyId, 100), /no account-credit reservation/, `${operationType}: a positive restore cannot be silently discarded`);
    for (const [key, value] of [["creditReservationId", "lost-reservation"], ["creditAppliedPence", 500], [operationType === "extension" ? "useAccountCredit" : "creditOptIn", true]]) {
      emptyOperation[key] = value;
      for (const action of [() => funding.consumeRentalCredit(ctx, operationType, emptyId), () => funding.releaseRentalCredit(ctx, operationType, emptyId), () => funding.restoreRentalCredit(ctx, operationType, emptyId)])
        await assert.rejects(action(), /reservation is missing/, `${operationType}: ${key} cannot be treated as a zero-credit operation`);
      if (key !== (operationType === "extension" ? "useAccountCredit" : "creditOptIn"))
        await assert.rejects(funding.reserveRentalCredit(ctx, { accountId: account._id, bookingId: booking._id, operationType, operationId: emptyId, requestedPence: 500 }), /reservation is missing/, `${operationType}: a missing reservation cannot be re-created after an accepted allocation`);
      emptyOperation[key] = key === "creditAppliedPence" ? 0 : undefined;
    }
    for (const action of [() => funding.consumeRentalCredit(ctx, operationType, `${table}-missing`), () => funding.releaseRentalCredit(ctx, operationType, `${table}-missing`), () => funding.restoreRentalCredit(ctx, operationType, `${table}-missing`)])
      await assert.rejects(action(), /operation is missing/, `${operationType}: a missing operation cannot be treated as zero credit`);
    const before=(tables.get("rental_credit_reservations")??[]).length;
    await assert.rejects(funding.reserveRentalCredit(ctx,{accountId:account._id,bookingId:booking._id,operationType,operationId:`${table}-missing`,requestedPence:500}),/operation is missing/,`${operationType}: a missing operation cannot reserve credit`);
    assert.equal((tables.get("rental_credit_reservations")??[]).length,before,`${operationType}: rejection creates no orphan reservation`);
    if(operationType==="extension"){
      const wrong=put(table,{type:"reschedule"});
      await assert.rejects(funding.reserveRentalCredit(ctx,{accountId:account._id,bookingId:booking._id,operationType,operationId:String(wrong._id),requestedPence:500}),/operation is missing/,"a non-extension request cannot reserve extension credit");
    }
    for (const action of ["consume", "release", "restore"]) {
      const owner = put("accounts", { email: `${operationType}-${action}@example.invalid` });
      const rental = put("bookings", { accountId: owner._id, status:"confirmed" });
      const source = put("credits", { accountId: owner._id, amount: 5, remaining: action === "restore" ? 0 : 5, kind: "refund", status: "active", createdAt: Date.now() - 3000, expiresAt: Date.now() + 86400000 });
      const operationId = `ownership-${operationType}-${action}`;
      const row = put("rental_credit_reservations", { accountId: owner._id, bookingId: rental._id, operationType, operationId, state: action === "restore" ? "consumed" : "reserved", amountPence: 500, allocations: [{ creditId: source._id, amountPence: 500, kind: "refund" }], createdAt: Date.now() - 2000, updatedAt: Date.now() });
      const operation = bindOperation(row);
      const invoke = () => action === "consume" ? funding.consumeRentalCredit(ctx, operationType, operationId) : action === "release" ? funding.releaseRentalCredit(ctx, operationType, operationId) : funding.restoreRentalCredit(ctx, operationType, operationId);
      for (const [key, wrong] of [["creditReservationId", "another-reservation"], ["bookingId", "another-booking"], [operationType === "addition" ? "customerAccountId" : "accountId", "another-account"], [operationType === "extension" ? "useAccountCredit" : "creditOptIn", false], ["creditAppliedPence", 499]]) {
        const original = operation[key]; operation[key] = wrong;
        await assert.rejects(invoke(), /no longer matches/, `${operationType} ${action} rejects mismatched ${key}`);
        operation[key] = original;
      }
      assert.equal(source.remaining, action === "restore" ? 0 : 5, `${operationType} ${action} leaves source unchanged on mismatch`);
      if (action === "consume") {
        rental.accountId = "another-account";
        await assert.rejects(invoke(), /no longer belongs/, `${operationType}: a transferred rental cannot consume the former owner's credit`);
        assert.equal(source.remaining, 5);rental.accountId = owner._id;
        const field={addition:"activeAdditionId",extension:"activeExtensionId",delivery:"activeDeliveryQuoteId",swap:"activeItemSwapId"}[operationType];
        for(const lock of [undefined,"different-operation"]){rental[field]=lock;await assert.rejects(invoke(),/no longer active/,`${operationType}: stale operation cannot consume credit`);assert.equal(source.remaining,5)}
        rental[field]=operationId;
        rental.cancellationDecision={};await assert.rejects(invoke(),/no longer active/);delete rental.cancellationDecision;
        rental.returnDecision={};await assert.rejects(invoke(),/no longer active/);delete rental.returnDecision;
        for(const status of ["cancelled","returned"]){rental.status=status;await assert.rejects(invoke(),/no longer active/);assert.equal(source.remaining,5)}rental.status="confirmed";
        const fieldAmount={addition:"lineTotal",extension:"priceDelta",delivery:"amountPence",swap:"quote"}[operationType],originalAmount=operation[fieldAmount];operation[fieldAmount]=operationType==="swap"?{deltaPence:499}:operationType==="delivery"?499:4.99;await assert.rejects(invoke(),/exceeds the eligible rental charge/,`${operationType}: credit cannot exceed the quoted charge`);assert.equal(source.remaining,5);operation[fieldAmount]=originalAmount;
        for(const status of ["expired","spent"]){source.status=status;await assert.rejects(invoke(),/available credit changed/,`${operationType}: closed credit cannot be debited`);assert.equal(source.remaining,5)}source.status="active";source.expiresAt=Date.now()-1000;
        const otherBooking=put("bookings",{accountId:owner._id,guestEmail:owner.email,status:"pending_payment",creditApplied:1,checkoutCreditState:"unspent",creditAllocations:[{creditId:source._id,amount:1,kind:"refund"}]});
        await assert.rejects(invoke(),/reservations need reconciliation/,`${operationType}: pending checkout credit cannot be spent twice`);assert.equal(source.remaining,5);otherBooking.status="cancelled";
      } else {
        rental.accountId = "another-account";
        if (action === "release") {
          await assert.rejects(invoke(), /no longer belongs/, `${operationType}: transferred rental cannot release credit`);
          assert.equal(row.state, "reserved");
          rental.accountId = owner._id;
        }
      }
      const result = await invoke();
      assert(action === "release" ? result : result.amountPence === 500, `${operationType} ${action} accepts its correctly bound reservation`);
      if (action === "consume") {
        rental.accountId = "another-account";
        await assert.rejects(invoke(), /no longer belongs/, `${operationType}: consumed replay cannot settle a transferred booking`);
        assert.equal(source.remaining, 0);rental.accountId = owner._id;
        const field={addition:"activeAdditionId",extension:"activeExtensionId",delivery:"activeDeliveryQuoteId",swap:"activeItemSwapId"}[operationType];delete rental[field];
        row.restoredPence=100;row.restoredAllocations=[{creditId:source._id,amountPence:100}];await assert.rejects(invoke(),/already been partly restored/,`${operationType}: partial refund cannot be reused as full payment`);row.restoredPence=0;row.restoredAllocations=[];
      }
      await invoke();
    }
  }
  for (const operationType of ["addition", "extension", "delivery", "swap"]) {
    const table = { addition: "rental_additions", extension: "booking_change_requests", delivery: "rental_delivery_quotes", swap: "rental_item_swaps" }[operationType];
    const owner = put("accounts", { email: `${operationType}-reservation-owner@example.invalid` });
    const other = put("accounts", { email: `${operationType}-reservation-other@example.invalid` });
    const rental = put("bookings", { accountId: owner._id, status: "confirmed" });
    const otherRental = put("bookings", { accountId: other._id, status: "confirmed" });
    const source = put("credits", { accountId: owner._id, amount: 5, remaining: 5, kind: "refund", status: "active", createdAt: Date.now(), expiresAt: Date.now() + 86400000 });
    const accountField = operationType === "addition" ? "customerAccountId" : "accountId";
    const operation = put(table, { bookingId: rental._id, [accountField]: owner._id, ...(operationType === "extension" ? { type: "extend",priceDelta:5 } : {}),...(operationType === "addition" ? { lineTotal:5 } : {}),...(operationType === "delivery" ? { amountPence:500 } : {}),...(operationType === "swap" ? { quote:{deltaPence:500} } : {}) });
    const args = { accountId: owner._id, bookingId: rental._id, operationType, operationId: String(operation._id), requestedPence: 500 };
    await assert.rejects(funding.reserveRentalCredit(ctx, { ...args, bookingId: otherRental._id }), /does not belong/, `${operationType}: another booking cannot reserve this operation's credit`);
    operation[accountField] = other._id;
    await assert.rejects(funding.reserveRentalCredit(ctx, args), /does not belong/, `${operationType}: another operation owner cannot reserve credit`);
    operation[accountField] = owner._id;
    rental.accountId = other._id;
    await assert.rejects(funding.reserveRentalCredit(ctx, args), /does not belong/, `${operationType}: a transferred booking cannot reserve the former owner's credit`);
    rental.accountId = owner._id;
    assert.equal(source.remaining, 5);
    const reservation = await funding.reserveRentalCredit(ctx, args);
    assert.equal(reservation.amountPence, 500);
    Object.assign(operation,{[operationType==='extension'?'useAccountCredit':'creditOptIn']:true,creditReservationId:reservation._id,creditAppliedPence:reservation.amountPence});
    assert.equal((await funding.reserveRentalCredit(ctx,args))._id,reservation._id,`${operationType}: exact bound reservation replays`);
    const concurrentReplays=await Promise.all(Array.from({length:4},()=>funding.reserveRentalCredit(ctx,args)));
    assert(concurrentReplays.every(row=>row._id===reservation._id),`${operationType}: concurrent replays use the same reservation`);
    for (const [field,wrong] of [['creditReservationId','rental_credit_reservations-foreign'],['creditAppliedPence',499],[operationType==='extension'?'useAccountCredit':'creditOptIn',false]]) {
      const saved=operation[field];operation[field]=wrong;
      await assert.rejects(funding.reserveRentalCredit(ctx,args),/no longer matches/,`${operationType}: replay rejects changed ${field}`);
      operation[field]=saved;
    }
    const optInField=operationType==='extension'?'useAccountCredit':'creditOptIn';
    delete operation[optInField];delete operation.creditReservationId;delete operation.creditAppliedPence;
    await assert.rejects(funding.reserveRentalCredit(ctx,args),/no longer matches/,`${operationType}: replay rejects fully erased bindings`);
    Object.assign(operation,{[optInField]:true,creditReservationId:reservation._id,creditAppliedPence:reservation.amountPence});
    operation.bookingId = otherRental._id;
    await assert.rejects(funding.reserveRentalCredit(ctx, args), /does not belong/, `${operationType}: retry rechecks operation ownership`);
    assert.equal(source.remaining, 5);
  }
  assert.throws(() => ledger.creditDebit({remaining: 1}, 1.01), /needs reconciliation/, "an overdraw cannot create negative credit");
  assert.throws(() => ledger.creditDebit({remaining: 1}, 0.001), /needs reconciliation/, "a fractional penny debit cannot be rounded into a valid payment");
  console.log("PASS account-credit reservation amount replay, use, refund restoration, and legacy-row compatibility; synthetic data only.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
