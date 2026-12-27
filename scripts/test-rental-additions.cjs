const assert = require("node:assert/strict");
const harness = require("./lib/rentalTestHarness.cjs");
const { load, db, put, tables, setMock, putFreshSharedStock, paidDiditFixture } = harness;
const { stagePhoto } = require("./lib/checkoutPhotoFixture.cjs");
process.env.ADMIN_TOKEN = "fixture-owner";
const state = load("convex/rentalAdditionState.ts"),
  bookings = load("convex/bookings.ts"),
  accounts = load("convex/accounts.ts"),
  ops = load("convex/rentalOperations.ts");
const selectCredit = state.selectAccountCredit.handler;
state.selectAccountCredit.handler = async (context, args) => {
  const addition = await context.db.get(args.additionId);
  return selectCredit(context, { expectedRentalCharge: addition.lineTotal, expectedSecurityCharge: addition.securityCharge, ...args });
};
const {dateLabel,londonRentalInstant}=load("shared/rentalWindow.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } },
  token = process.env.ADMIN_TOKEN;
const unit = put("inventory_units", { name: "Lens", quantityOwned: 10 });
const listing = put("listings", {
  title: "Lens kit",
  active: true,
  reviewedImageUrls: ["https://cdn.example.invalid/lens-kit-reviewed.jpg"],
  pricing: { daily: 30 },
  depositAmount: 100,
  components: [{ inventoryUnitId: unit._id, qty: 1 }],
});
const account = put("accounts", { email: "additions@rental-test.invalid", normalizedEmail: "additions@rental-test.invalid", emailVerifiedAt: Date.now()-1000 });
put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
put("sessions", { accountId: account._id, token: "addition-renter", expiresAt: Date.now() + 86400000 });
const start = new Date().setUTCHours(0,0,0,0) + 10 * 86400000,
  end = start + 86400000;
function booking(status = "confirmed") {
  return put("bookings", {
    ...(status !== "pending_payment" ? paidDiditFixture(start) : {}),
    guestEmail: account.email,
    status,
    subtotal: 60,
    total: 110,
    depositAmount: 50,
    depositHoldAmount: 100,
    protection: "verify",
    stripePaymentIntentId: status === "confirmed" ? "pi_base" : undefined,
    stripeCheckoutSessionId: "cs_original",
    stripeDepositIntentId: status === "confirmed" ? "pi_old_hold" : undefined,
    depositHoldExpiresAt: Date.now() + 7 * 86400000,
    lineItems: [
      {
        listingId: listing._id,
        title: "Lens kit",
        qty: 1,
        start,
        end,
        lineTotal: 60,
      },
    ],
  });
}
const request = (b) => ({
  token,
  bookingId: b._id,
  requestId: `request-addition-${b._id}`,
  listingId: listing._id,
  qty: 1,
  reason: "Customer requested lens",
});
(async () => {
  putFreshSharedStock();
  const { stockWindow } = load("convex/lib/stockWindows.ts");
  const { assertRentalAllocation } = load("convex/lib/rentalAllocation.ts");
  for (const precise of [true, false]) {
    const dated = booking();
    dated.pickupTime = "10:00";
    dated.returnTime = "18:00";
    const baseWindow = stockWindow({ ...dated.lineItems[0], pickupTime: dated.pickupTime, returnTime: dated.returnTime }, precise);
    const windowRow = put("reservations", { ...baseWindow, bookingId: dated._id, listingId: listing._id, inventoryUnitId: unit._id, qty: 1, source: "site", status: "confirmed" });
    const addition = await state.prepare.handler(ctx, request(dated));
    await state.markPaid.handler(ctx, { id: addition._id, paymentIntentId: `pi_dated_addition_${precise}`, amountPence: Math.round((addition.lineTotal + addition.securityCharge) * 100) });
    await state.bindHold.handler(ctx, { id: addition._id, intentId: `pi_dated_hold_${precise}`, status: "held", expiresAt: Date.now() + 86400000 });
    const hold = (tables.get("reservations") ?? []).find(row => row.externalRef === `addition:${addition._id}`);
    hold.end += 86400000;
    await assert.rejects(state.apply.handler(ctx, { id: addition._id }), /stock hold needs reconciliation/);
    assert.equal(dated.lineItems.length, 1);
    assert.equal(addition.supplementalInvoice, undefined);
    hold.end -= 86400000;
    assert.equal((await state.apply.handler(ctx, { id: addition._id })).applied, true);
    const rows = (tables.get("reservations") ?? []).filter(row => row.bookingId === dated._id);
    const added = rows.find(row => row._id !== windowRow._id);
    assert.equal(added.start, baseWindow.start);
    assert.equal(added.end, baseWindow.end);
    assert.equal(added.endExclusive, true);
    assert.equal(added.turnaroundBufferMinutes, 60);
    assert.equal(await assertRentalAllocation(ctx, dated, rows), precise ? "precise" : "day");
    for (const row of rows) await db.delete(row._id);
  }
  const realNow = Date.now;
  try {
    for (const [label, now, today] of [
      ["summer midnight", Date.parse("2030-06-30T23:30:00Z"), Date.UTC(2030, 6, 1)],
      ["spring DST transition", Date.parse("2030-03-31T23:30:00Z"), Date.UTC(2030, 3, 1)],
      ["winter midnight", Date.parse("2030-11-01T00:30:00Z"), Date.UTC(2030, 10, 1)],
    ]) {
      Date.now = () => now;
      putFreshSharedStock();
      const datedBooking = booking();
      datedBooking.depositHoldExpiresAt = now + 7 * 86400000;
      datedBooking.lineItems[0].start = today - 86400000;
      datedBooking.lineItems[0].end = today + 86400000;
      const args = request(datedBooking);
      const past = {...args, start: today - 86400000, end: today + 86400000};
      const preview = await state.preview.handler(ctx, past);
      assert.equal(preview.ok, false, `${label}: preview rejects a past start`);
      assert.match(preview.reason, /current or future rental dates/);
      await assert.rejects(state.prepare.handler(ctx, past), /current or future rental dates/, `${label}: prepare rejects a past start`);
      const prepared = await state.prepare.handler(ctx, args);
      assert.equal(prepared.start, today, `${label}: default start is the London calendar day`);
      Date.now = () => now + 86400000;
      assert.equal((await state.prepare.handler(ctx, args))._id, prepared._id, `${label}: identical replay preserves the existing proposal`);
    }
  } finally { Date.now = realNow; putFreshSharedStock(); }
  for (const field of ['activeAdditionId', 'activeDeliveryQuoteId', 'activeExtensionId', 'activePriceAdjustmentId', 'activeItemSwapId']) {
    const locked = booking();
    locked[field] = 'other-operation';
    const args = request(locked);
    const preview = await state.preview.handler(ctx, args);
    assert.equal(preview.ok, false, `${field}: preview rejects a competing operation`);
    assert.match(preview.reason, /current item addition or approved extension/);
    await assert.rejects(state.prepare.handler(ctx, args), /current item addition or approved extension/, `${field}: prepare enforces the same fence`);
    assert.equal((tables.get('rental_additions') ?? []).some(row => row.requestId === args.requestId), false);
    locked[field] = undefined;
  }
  const stockFence = put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1 });
  process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
  const fencedBooking = booking();
  await assert.rejects(state.prepare.handler(ctx, request(fencedBooking)), /recovery is in progress/, "Addition preparation cannot reserve stock while locked");
  assert.equal(fencedBooking.activeAdditionId, undefined);
  stockFence.state = "open";
  const fencedAddition = await state.prepare.handler(ctx, request(fencedBooking));
  const fencedHolds = (tables.get("reservations") ?? []).filter(row => row.externalRef === `addition:${fencedAddition._id}`);
  assert.ok(fencedHolds.length, "Preparation creates stock holds when open");
  stockFence.state = "locked";
  await assert.rejects(state.close.handler(ctx, { id: fencedAddition._id, refunded: false }), /recovery is in progress/, "Addition closure cannot release stock while locked");
  assert.ok(fencedHolds.every(row => (tables.get("reservations") ?? []).includes(row)));
  assert.equal(fencedBooking.activeAdditionId, fencedAddition._id);
  stockFence.state = "open";
  await state.close.handler(ctx, { id: fencedAddition._id, refunded: false });
  assert.ok(fencedHolds.every(row => !(tables.get("reservations") ?? []).includes(row)));
  delete process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL;
  const staleBooking=booking(),stockState=(tables.get('rmv2_sync_state')??[]).find(row=>row.key==='shared-stock-v1');
  stockState.lastSyncedAt=Date.now()-600000;
  const stalePreview=await state.preview.handler(ctx,request(staleBooking));
  assert.equal(stalePreview.ok,false,'a stale Manager snapshot cannot produce an available addition');
  assert.match(stalePreview.reason,/stock needs a fresh check/);
  await assert.rejects(state.prepare.handler(ctx,request(staleBooking)),/stock needs a fresh check/);
  assert.equal(staleBooking.activeAdditionId,undefined);
  putFreshSharedStock();
  for (const status of ["confirmed", "pending_payment"]) {
    const rental = booking(status);
    const addition = await state.prepare.handler(ctx, request(rental));
    const args = { id: addition._id, creditOptIn: false, creditAppliedPence: 0 };
    stockState.lastSyncedAt = Date.now() - 600000;
    await assert.rejects(state.markSessionCreation.handler(ctx,args), /stock needs a fresh check/);
    assert.equal(addition.sessionCreationPending, undefined);
    assert.equal(rental.stripeCheckoutSessionId, "cs_original");
    putFreshSharedStock();
    unit.quantityOwned = 1;
    await assert.rejects(state.markSessionCreation.handler(ctx,args), /already reserved/);
    assert.equal(addition.sessionCreationPending, undefined);
    unit.quantityOwned = 10;
    await state.markSessionCreation.handler(ctx,args);
    assert.equal(addition.sessionCreationPending, true);
    stockState.lastSyncedAt = Date.now() - 600000;
    await state.markSessionCreation.handler(ctx,args);
    assert.equal(addition.sessionCreationPending, true, "A pending creation retains its idempotent recovery path");
    putFreshSharedStock();
    for (const row of (tables.get("reservations") ?? []).filter(row => row.bookingId === rental._id)) await db.delete(row._id);
  }
  const conflictBooking=booking(),conflictAddition=await state.prepare.handler(ctx,request(conflictBooking));
  await state.markPaid.handler(ctx,{id:conflictAddition._id,paymentIntentId:'pi_stock_conflict',amountPence:Math.round((conflictAddition.lineTotal+conflictAddition.securityCharge)*100)});
  await state.bindHold.handler(ctx,{id:conflictAddition._id,intentId:'pi_stock_conflict_hold',status:'held',expiresAt:Date.now()+86400000});
  const paidState=(await db.get(conflictAddition._id)).status;
  stockState.lastSyncedAt=Date.now()-600000;
  await assert.rejects(state.apply.handler(ctx,{id:conflictAddition._id}),/stock needs a fresh check/,'paid recovery waits rather than using stale stock');
  assert.equal(conflictBooking.lineItems.length,1);
  assert.equal((await db.get(conflictAddition._id)).paymentIntentId,'pi_stock_conflict','paid evidence survives a stale snapshot');
  assert.equal((await db.get(conflictAddition._id)).status,paidState,'stale stock does not refund or close the paid addition');
  putFreshSharedStock();
  unit.quantityOwned=0;
  assert.deepEqual(await state.apply.handler(ctx,{id:conflictAddition._id}),{closed:true,reason:'inventory_or_exposure_unavailable'},'stock failure is distinguishable while preserving the existing closed contract');
  assert.equal(conflictBooking.lineItems.length,1,'a stock conflict cannot attach an item');
  assert.equal((await db.get(conflictAddition._id)).paymentIntentId,'pi_stock_conflict','payment evidence remains recorded');
  unit.quantityOwned=10;
  const exposureBooking=booking(),exposureAddition=await state.prepare.handler(ctx,request(exposureBooking));
  await state.markPaid.handler(ctx,{id:exposureAddition._id,paymentIntentId:'pi_exposure_conflict',amountPence:Math.round((exposureAddition.lineTotal+exposureAddition.securityCharge)*100)});
  await state.bindHold.handler(ctx,{id:exposureAddition._id,intentId:'pi_exposure_hold',status:'held',expiresAt:Date.now()+86400000});
  listing.depositAmount=13000;
  assert.deepEqual(await state.apply.handler(ctx,{id:exposureAddition._id}),{closed:true},'exposure guard retains its pre-existing closed outcome, distinct from inventory classification');
  assert.equal(exposureBooking.lineItems.length,1);assert.equal((await db.get(exposureAddition._id)).paymentIntentId,'pi_exposure_conflict');
  listing.depositAmount=100;
  for(const row of [...(tables.get('reservations')??[])])if([`addition:${conflictAddition._id}`,`addition:${exposureAddition._id}`].includes(row.externalRef))await db.delete(row._id);
  const minimumBooking = booking();
  listing.minimumRentalDays = 3;
  await assert.rejects(state.prepare.handler(ctx, request(minimumBooking)), /Lens kit requires at least 3 rental days/, "an added item cannot bypass its minimum rental period");
  delete listing.minimumRentalDays;
  const failedRefundBooking = booking();
  const failedRefund = put('rental_refunds',{bookingId:failedRefundBooking._id,requestId:'addition-failed-refund',amountPence:1000,status:'failed'});
  await assert.rejects(state.prepare.handler(ctx,request(failedRefundBooking)),/refund to settle/i,'a failed refund fences a new equipment addition');
  await db.delete(failedRefund._id);
  const security=load('shared/rentalSecurity.ts'), saved=load('shared/savedCardSecurity.ts'), legal=load('src/lib/legal.ts'), agreements=load('shared/rentalAgreement.ts');
  const guarded=booking(),signedAt=Date.now()-1000,guardedLimit=security.immediateClaimSecurityLimit(100),guardedConsent=saved.immediateClaimConsentText(guardedLimit);
  Object.assign(guarded,{accountId:account._id,customerName:'Test renter',customerEmail:account.email,billingAddress:'Example street',fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00',currency:'GBP',deliveryFee:0,agreementName:'Test renter',agreementDocs:legal.agreementsForSecurityPolicy(security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION),securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,securityHoldConsentAt:signedAt,laterChargeConsentAt:signedAt,agreementSignedAt:signedAt,securityPolicyVersion:security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,depositAmount:0,depositHoldAmount:0,savedCardLimit:guardedLimit,savedCardConsentText:guardedConsent,replacementValues:[{listingId:listing._id,unitPence:10000}]});
  guarded.agreementSnapshot=agreements.snapshotAgreement({...guarded,agreementReplacementValues:guarded.replacementValues},signedAt,guarded.total,0);
  const higherUnit=put('inventory_units',{name:'Higher-value guarded item',quantityOwned:2});
  const higherListing=put('listings',{title:'Higher-value guarded item',active:true,pricing:{daily:30},depositAmount:1000,components:[{inventoryUnitId:higherUnit._id,qty:1}]});
  await assert.rejects(state.prepare.handler(ctx,{...request(guarded),listingId:higherListing._id}),/separate renter consent/,'the addition handler cannot silently raise an existing signed cap');
  const guardedProposal=await state.prepare.handler(ctx,request(guarded));
  await state.markPaid.handler(ctx,{id:guardedProposal._id,paymentIntentId:'pi_guarded_fixture',amountPence:Math.round(guardedProposal.lineTotal*100)});
  guarded.agreementSnapshot=undefined;
  assert.deepEqual(await state.apply.handler(ctx,{id:guardedProposal._id}),{closed:true},'changed consent closes paid settlement for durable withdrawal');
  assert.equal(guarded.lineItems.length,1,'no item attaches after consent becomes unverifiable');
  assert.equal((await db.get(guardedProposal._id)).paymentIntentId,'pi_guarded_fixture','the paid receipt remains recorded for withdrawal');
  assert.equal(guarded.activeAdditionId,guardedProposal._id,'the paid proposal stays fenced until the withdrawal workflow resolves');

  // Current scaled-consent regression: the signed value, not the historical
  // flat SetupIntent tier, determines a new rental's card ceiling. A kit line
  // is valued as one listed kit; repeated kits in an addition multiply by qty.
  const scaledPolicy=security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION;
  const scaledAccount=put('accounts',{email:'scaled-security@rental-test.invalid',name:'Scaled Fixture',address:'1 Example Road, London',emailVerifiedAt:Date.now()-1000,renterPersonKey:'scaled-security-person'});
  const scaledUnit=put('inventory_units',{name:'Scaled camera kit stock',quantityOwned:10});
  const scaledBase=put('listings',{title:'£4,500 camera kit',active:true,pricing:{daily:30},depositAmount:4500,components:[{inventoryUnitId:scaledUnit._id,qty:1}]});
  const scaledSignedAt=Date.now()-1000,scaledLimit=security.immediateClaimSecurityLimit(4500),scaledConsent=saved.immediateClaimConsentText(scaledLimit);
  const scaledBooking=booking();
  Object.assign(scaledBooking,{accountId:scaledAccount._id,guestEmail:scaledAccount.email,status:'confirmed',securityPolicyVersion:scaledPolicy,depositAmount:0,depositHoldAmount:0,savedCardLimit:scaledLimit,savedCardConsentText:scaledConsent,subtotal:60,total:60,stripePaymentIntentId:'pi_scaled_security_base',stripeCheckoutSessionId:'cs_scaled_security_base',verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:scaledSignedAt,verificationExpiresAt:scaledSignedAt+90*86400000,diditSessionId:'didit-scaled-security',renterPersonKey:scaledAccount.renterPersonKey,customerName:scaledAccount.name,customerEmail:scaledAccount.email,billingAddress:scaledAccount.address,fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00',currency:'GBP',deliveryFee:0,agreementName:scaledAccount.name,agreementDocs:legal.agreementsForSecurityPolicy(scaledPolicy),securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,securityHoldConsentAt:scaledSignedAt,laterChargeConsentAt:scaledSignedAt,agreementSignedAt:scaledSignedAt,replacementValues:[{listingId:scaledBase._id,unitPence:450000}],lineItems:[{listingId:scaledBase._id,title:scaledBase.title,qty:1,start,end,lineTotal:60}]});
  scaledBooking.agreementSnapshot=agreements.snapshotAgreement({...scaledBooking,agreementReplacementValues:scaledBooking.replacementValues},scaledSignedAt,scaledBooking.total,0);
  scaledAccount.rentalVerification={sourceBookingId:scaledBooking._id,name:'scaled fixture',address:'1 example road london',verifiedAt:scaledSignedAt,expiresAt:scaledSignedAt+90*86400000};
  assert.equal(saved.assertSavedCardConsent(scaledBooking),250,'a new £4,500 booking signs the continuously scaled £250 ceiling');
  const quantityKitUnit=put('inventory_units',{name:'Quantity kit stock',quantityOwned:10});
  const quantityKit=put('listings',{title:'Quantity camera kit',active:true,pricing:{daily:30},depositAmount:250,components:[{inventoryUnitId:quantityKitUnit._id,qty:1}]});
  await assert.rejects(state.prepare.handler(ctx,{...request(scaledBooking),requestId:`scaled-over-cap-${scaledBooking._id}`,listingId:quantityKit._id,qty:2,start,end}),/separate renter consent/,'two added kits push £4,500 to £5,000, so the new £300 ceiling needs separate renter consent before payment');
  assert.equal(scaledBooking.activeAdditionId,undefined,'an over-ceiling addition is rejected before creating a payable proposal');

  // A paid quote is revalued at attachment. If authoritative kit replacement
  // values rise after payment and cross a ceiling tier, it cannot silently
  // attach under the old signed permission.
  putFreshSharedStock();
  const thresholdUnit=put('inventory_units',{name:'Threshold kit stock',quantityOwned:10});
  const thresholdBase=put('listings',{title:'£3,500 base kit',active:true,pricing:{daily:30},depositAmount:3500,components:[{inventoryUnitId:thresholdUnit._id,qty:1}]});
  const thresholdKit=put('listings',{title:'Two small camera kits',active:true,pricing:{daily:30},depositAmount:100,components:[{inventoryUnitId:thresholdUnit._id,qty:1}]});
  const thresholdBooking=booking();
  const thresholdAccount=put('accounts',{email:'threshold-security@rental-test.invalid',name:'Threshold Fixture',address:'2 Example Road, London',emailVerifiedAt:Date.now()-1000,renterPersonKey:'threshold-security-person'});
  Object.assign(thresholdBooking,{accountId:thresholdAccount._id,guestEmail:thresholdAccount.email,status:'confirmed',securityPolicyVersion:scaledPolicy,depositAmount:0,depositHoldAmount:0,savedCardLimit:100,savedCardConsentText:saved.immediateClaimConsentText(100),stripePaymentIntentId:'pi_threshold_security_base',stripeCheckoutSessionId:'cs_threshold_security_base',subtotal:60,total:60,customerName:thresholdAccount.name,customerEmail:thresholdAccount.email,billingAddress:thresholdAccount.address,fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00',currency:'GBP',deliveryFee:0,renterPersonKey:thresholdAccount.renterPersonKey,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:scaledSignedAt,verificationExpiresAt:scaledSignedAt+90*86400000,diditSessionId:'didit-threshold-security',agreementName:thresholdAccount.name,agreementDocs:legal.agreementsForSecurityPolicy(scaledPolicy),securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,securityHoldConsentAt:scaledSignedAt,laterChargeConsentAt:scaledSignedAt,agreementSignedAt:scaledSignedAt,replacementValues:[{listingId:thresholdBase._id,unitPence:350000}],lineItems:[{listingId:thresholdBase._id,title:thresholdBase.title,qty:1,start,end,lineTotal:60}]});
  const thresholdValues=[{listingId:thresholdBase._id,unitPence:350000}];
  thresholdBooking.replacementValues=thresholdValues;
  thresholdBooking.agreementSnapshot=agreements.snapshotAgreement({...thresholdBooking,agreementReplacementValues:thresholdValues},scaledSignedAt,thresholdBooking.total,0);
  thresholdAccount.rentalVerification={sourceBookingId:thresholdBooking._id,name:'threshold fixture',address:'2 example road london',verifiedAt:scaledSignedAt,expiresAt:scaledSignedAt+90*86400000};
  const thresholdArgs={...request(thresholdBooking),requestId:`threshold-paid-addition-${thresholdBooking._id}`,listingId:thresholdKit._id,qty:2,start,end};
  const thresholdProposal=await state.prepare.handler(ctx,thresholdArgs);
  assert.equal(thresholdProposal.proposedSavedCardLimit,undefined,'a SetupIntent addition does not silently rewrite the renter’s signed ceiling');
  await state.markPaid.handler(ctx,{id:thresholdProposal._id,paymentIntentId:'pi_threshold_addition',amountPence:Math.round(thresholdProposal.lineTotal*100)});
  thresholdKit.depositAmount=250;
  assert.deepEqual(await state.apply.handler(ctx,{id:thresholdProposal._id}),{closed:true},'a paid two-kit addition that would move the aggregate from £3,700/£100 to £4,000/£200 is stopped for separate consent');
  assert.equal(thresholdBooking.lineItems.length,1,'a paid addition cannot attach after the current authoritative ceiling rises');
  assert.equal((await db.get(thresholdProposal._id)).paymentIntentId,'pi_threshold_addition','the paid receipt stays recorded for the normal recovery/refund path');

  const small=booking();Object.assign(small,{securityPolicyVersion:'2026-10-value-bands-v1',depositAmount:100,depositHoldAmount:0,total:160,stripeDepositIntentId:undefined});
  const proposed=await state.prepare.handler(ctx,{...request(small),qty:2});
  for (const policy of [security.SETUP_INTENT_SECURITY_POLICY_VERSION, security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION]) {
    const creditBooking = booking();
    const creditAddition = put("rental_additions", { bookingId: creditBooking._id, start, status: "prepared", title: "Credit lens", qty: 1, lineTotal: 30, securityCharge: 0, holdTotal: 0, securityPolicyVersion: policy, creditOptIn: true, creditAppliedPence: 1000, cardDuePence: 2000 });
    creditBooking.activeAdditionId = creditAddition._id;
    await state.bindSession.handler(ctx, { id: creditAddition._id, sessionId: `cs_${policy}`, url: "https://checkout.stripe.com/test" });
    const message = (tables.get("messages") ?? []).filter(row => row.bookingId === creditBooking._id).at(-1);
    assert.match(message.text, /£10\.00 account credit applied; £20\.00 remains to pay/);
    assert.match(message.text, /No deposit or card hold is added/);
    assert.doesNotMatch(message.text, /updated card hold/i);
    creditBooking.status = "cancelled";
  }
  assert.equal(proposed.holdTotal,100,'Adding items across £300 requires the new £100 hold');
  assert.equal(proposed.securityCharge,0,'The paid £100 deposit is preserved, not charged again as half the hold');
  const modern=booking();Object.assign(modern,{securityPolicyVersion:'2026-10-ten-percent-hold-v2',depositAmount:100,depositHoldAmount:10});
  const extraUnit=put('inventory_units',{name:'Modern addition',quantityOwned:10});
  const extraListing=put('listings',{title:'Modern lens',active:true,pricing:{daily:30},depositAmount:200,components:[{inventoryUnitId:extraUnit._id,qty:1}]});
  const modernProposal=await state.prepare.handler(ctx,{...request(modern),listingId:extraListing._id,qty:2});
  assert.equal(modernProposal.holdTotal,50,'A new-policy addition uses 10% of the complete £500 equipment value');assert.equal(modernProposal.securityCharge,0,'The upfront payment is separate and already paid');
  const b = booking();
  const originalInvoiceSnapshot = {
    number: `DBC-${String(b._id).slice(-8).toUpperCase()}`,
    issuedAt: Date.now(),
    lineItems: [{ title: "Lens kit", lineTotal: 60 }],
    subtotal: 60,
    total: 110,
  };
  Object.assign(b, {
    invoiceSnapshot: structuredClone(originalInvoiceSnapshot),
    verificationProvider: "didit",
    diditSessionId: "original-didit-session",
    idVerifyStatus: "verified",
    idVerificationSource: "didit",
  });
  await assert.rejects(
    state.prepare.handler(ctx, { ...request(b), token: "foreign" }),
    /unauthorized/,
  );
  const r = await state.prepare.handler(ctx, request(b));
  assert.equal(b.activeAdditionId, r._id);
  const renterCard = await state.customerState.handler(ctx, { token: "addition-renter", bookingId: b._id });
  assert.equal(renterCard.expiresAt, Math.floor(r.createdAt / 1000) * 1000 + 24 * 3600000, "The renter deadline matches Stripe's second-precision checkout expiry");
  assert.equal(renterCard.securityAcceptanceDeadline, r.createdAt + 23 * 3600000, "Security consent uses its earlier authoritative cutoff");
  assert(Math.abs(renterCard.serverNow - Date.now()) < 5000, "The card receives server time independently of the customer's device clock");
  assert.deepEqual(renterCard.imageSources, ["https://cdn.example.invalid/lens-kit-reviewed.jpg"], "the renter proposal uses the reviewed listing photo");
  assert.equal(renterCard.rentalCharge, r.lineTotal, "the renter card shows the saved net rental charge");
  assert.equal(renterCard.amount, renterCard.rentalCharge + r.securityCharge, "the amount due matches rental plus separately shown security");
  assert.equal(
    (await state.prepare.handler(ctx, request(b)))._id,
    r._id,
    "saved request wins on retry",
  );
  for (const change of [{qty:2},{listingId:'listings-other'},{complimentary:true},{reason:'Different reason'},{start:start+86400000},{end:end+86400000}]) {
    await assert.rejects(state.prepare.handler(ctx,{...request(b),...change}),/saved item request has different details/i);
  }
  const historicIdentity={requestIdentityVersion:r.requestIdentityVersion,requestedComplimentary:r.requestedComplimentary};delete r.requestIdentityVersion;delete r.requestedComplimentary;
  await assert.rejects(state.prepare.handler(ctx,request(b)),/saved item request has different details/i,'Legacy retry with unspecified dates is ambiguous');
  assert.equal((await state.prepare.handler(ctx,{...request(b),start:r.start,end:r.end,complimentary:r.complimentary}))._id,r._id,'A legacy saved proposal can resume with its explicit saved details');
  const legacyComplimentary=r.complimentary;
  for(const ambiguous of [undefined,true]){r.complimentary=ambiguous;await assert.rejects(state.prepare.handler(ctx,{...request(b),start:r.start,end:r.end,complimentary:!!ambiguous}),/saved item request has different details/i,'Missing and true legacy flags cannot prove the original request');}
  r.complimentary=legacyComplimentary;
  Object.assign(r,historicIdentity);
  delete r.requestedComplimentary;await assert.rejects(state.prepare.handler(ctx,request(b)),/saved item request has different details/i,'An incomplete versioned identity cannot be replayed');r.requestedComplimentary=historicIdentity.requestedComplimentary;
  const durationUnit=put("inventory_units",{name:"Uplifted duration-tier addition",quantityOwned:20});
  const durationListing=put("listings",{title:"Uplifted duration-tier addition",active:true,pricing:{daily:29,day3:25,day7:20},depositAmount:100,components:[{inventoryUnitId:durationUnit._id,qty:1}]});
  for(const [days,total] of [[1,29],[3,79],[7,143]]){
    const durationBooking=booking();
    const prepared=await state.prepare.handler(ctx,{...request(durationBooking),requestId:`duration-addition-${days}-${durationBooking._id}`,listingId:durationListing._id,start,end:start+(days-1)*86400000});
    assert.equal(prepared.lineTotal,total,`${days}-day addition uses the shared uplifted duration tier`);
  }
  await assert.rejects(
    state.prepare.handler(ctx, {
      ...request(b),
      requestId: "second-addition-012345",
    }),
    /current item addition/,
  );
  await assert.rejects(state.apply.handler(ctx, { id: r._id }), /Payment/);
  assert.equal(r.supplementalInvoice,undefined,"an unpaid addition has no issued supplement");
  assert.equal((await state.supplementalInvoiceSummaries.handler(ctx,{token,bookingIds:[b._id]})).length,0,"admin invoice search hides unpaid additions");
  await state.bindSession.handler(ctx, {
    id: r._id,
    sessionId: "cs_addition",
    url: "https://checkout.stripe.com/test",
  });
  const initialAdditionAmount=Math.round((r.lineTotal+r.securityCharge+(r.membershipFee??0))*100);
  await state.markPaid.handler(ctx, { id: r._id, paymentIntentId: "pi_added", amountPence:initialAdditionAmount });
  r.title="Lens kit | tags: internal search";
  assert.equal(await state.supplementalInvoiceData.handler(ctx,{token,bookingId:b._id,additionId:r._id}),null,"a paid but unapplied addition has no published invoice");
  await assert.rejects(
    state.markPaid.handler(ctx, { id: r._id, paymentIntentId: "pi_foreign", amountPence:initialAdditionAmount }),
    /mismatch/,
  );
  await state.bindHold.handler(ctx, {
    id: r._id,
    intentId: "pi_new_hold",
    status: "held",
    expiresAt: Date.now() + 86400000,
  });
  b.itemPaymentLedgerVersion=1;b.itemPaymentLedger=[{listingId:b.lineItems[0].listingId,qty:1,sources:[{paymentIntentId:'pi_base',amountPence:6000}]}];
  const unresolvedReceipt = put("swap_stock_applied_receipts", { bookingId: b._id, deliveryState: "pending" });
  await assert.rejects(state.apply.handler(ctx, { id: r._id }), /stock reconciliation/);
  assert.equal(b.activeAdditionId, r._id);
  await db.patch(unresolvedReceipt._id, { deliveryState: "acknowledged", stockRisk: false });
  const additionHold = (tables.get("reservations") ?? []).find((row) => row.externalRef === `addition:${r._id}`);
  assert.ok(additionHold, "the addition has an identified temporary stock hold");
  await state.apply.handler(ctx, { id: r._id });
  const additionIdentity = b.lineItems.at(-1).lineInstanceId;
  assert.match(additionIdentity, /^[0-9a-f-]{36}$/);
  if(r.securityCharge===0 && !(r.membershipFee??0))assert.deepEqual(b.itemPaymentLedger[1].sources,[{paymentIntentId:'pi_added',amountPence:Math.round(r.lineTotal*100)}],'a straightforward paid addition records its own provider source');
  else assert.equal(b.itemPaymentLedger,undefined,'an addition with ambiguous extra funding invalidates provenance rather than guessing');
  const total = b.total,
    lines = b.lineItems.length;
  await state.apply.handler(ctx, { id: r._id });
  assert.equal(b.lineItems.at(-1).lineInstanceId, additionIdentity, "addition retries retain the committed line identity");
  assert.equal(b.total, total);
  assert.equal(b.lineItems.length, lines);
  const appliedMessages=tables.get('messages').filter(row=>row.meta?.kind==='equipment_addition_applied'&&row.meta.additionId===r._id);
  assert.equal(appliedMessages.length,1,'Applying the same addition does not duplicate its notification');
  assert.equal(appliedMessages[0].meta.lineInstanceId,additionIdentity);
  assert.equal(tables.get('renter_notifications').find(row=>row.messageId===appliedMessages[0]._id).notice,'equipment_added');
  assert.equal(lines, 2);
  assert.equal(b.activeAdditionId, undefined);
  assert.equal(r.bookingId, b._id, "a paid addition amends its original rental rather than creating another booking");
  assert.equal(b.diditSessionId, "original-didit-session", "an addition reuses the existing rental's verified Didit session without opening a duplicate");
  assert.deepEqual(b.invoiceSnapshot, originalInvoiceSnapshot, "an equipment addition never rewrites the original signed and paid invoice snapshot");
  const supplementalInvoiceSnapshot=structuredClone(r.supplementalInvoice);
  assert.ok(supplementalInvoiceSnapshot,"successfully applied paid additions freeze their own invoice snapshot");
  assert.equal(supplementalInvoiceSnapshot.title,"Lens kit","supplemental invoices strip internal catalogue search labels");assert.equal(supplementalInvoiceSnapshot.qty,r.qty);
  assert.equal(supplementalInvoiceSnapshot.rentalAmountPence,Math.round(r.lineTotal*100));
  assert.equal(supplementalInvoiceSnapshot.cardPaidPence,r.cardPaidPence,"the supplement records captured card money only");
  assert.equal(supplementalInvoiceSnapshot.accountCreditAppliedPence,0,"credit is not mislabeled as card money");
  assert.equal(supplementalInvoiceSnapshot.securityAuthorizationPence,Math.round(r.holdTotal*100),"a card authorisation remains separate from payment");
  const supplementalRows=await state.supplementalInvoiceSummaries.handler(ctx,{token,bookingIds:[b._id]});
  assert.equal(supplementalRows.length,1,"the admin invoice library can find the applied supplement");
  assert.equal(supplementalRows[0].additionId,r._id);assert.equal(supplementalRows[0].cardPaidPence,r.cardPaidPence);
  const supplementalData=await state.supplementalInvoiceData.handler(ctx,{token,bookingId:b._id,additionId:r._id});
  assert.equal(supplementalData.number,supplementalInvoiceSnapshot.number,"the issued document query is linked to its addition and booking");
  assert.equal(supplementalData.totalDuePence,supplementalInvoiceSnapshot.totalDuePence);
  assert.equal(await state.supplementalInvoiceData.handler(ctx,{token:"invalid",bookingId:b._id,additionId:r._id}),null,"an unrelated session cannot read the invoice");
  const exactAdditionPdf = () => state.supplementalInvoiceData.handler(ctx,{token,bookingId:b._id,additionId:r._id});
  const exactAdditionList = () => state.supplementalInvoiceSummaries.handler(ctx,{token,bookingIds:[b._id]});
  const paidAdditionLines = b.lineItems;
  await db.patch(b._id, {lineItems:paidAdditionLines.map(line=>({...line,start:line.start+86400000,end:line.end+86400000}))});
  assert.deepEqual(await exactAdditionPdf(),supplementalData,"a later item reschedule or extension cannot remove or rewrite the paid addition invoice");
  assert.deepEqual(await exactAdditionList(),supplementalRows);
  await db.patch(b._id,{lineItems:paidAdditionLines});
  await db.patch(r._id,{supplementalInvoice:{...supplementalInvoiceSnapshot,sessionId:'cs_other_addition'}});
  assert.deepEqual(await exactAdditionList(),[],"a stale payment session must disappear from the admin invoice library");
  assert.equal(await exactAdditionPdf(),null);
  await db.patch(r._id,{supplementalInvoice:supplementalInvoiceSnapshot});
  const exactAdditionOwner=r.customerAccountId;
  await db.patch(r._id,{customerAccountId:'accounts-other-invoice-owner'});
  assert.deepEqual(await exactAdditionList(),[],"a foreign addition does not appear on the current rental's invoice list");
  assert.equal(await exactAdditionPdf(),null);
  await db.patch(r._id,{customerAccountId:exactAdditionOwner});
  process.env.ADMIN_SESSION_BILLING_PORTAL_V2="enabled";
  try {
    assert.deepEqual(await state.supplementalInvoiceSummaries.handler(ctx,{token:"addition-renter",bookingIds:[b._id]}),supplementalRows);
    assert.deepEqual(await state.supplementalInvoiceData.handler(ctx,{token:"addition-renter",bookingId:b._id,additionId:r._id}),supplementalData);
    assert.deepEqual(await exactAdditionList(),[],"the legacy admin token loses invoice list access under scoped billing authorization");
    assert.equal(await exactAdditionPdf(),null);
  } finally {delete process.env.ADMIN_SESSION_BILLING_PORTAL_V2;}
  assert.equal(b.stripeDepositIntentId, "pi_new_hold");
  assert.deepEqual(b.depositHoldPreviousIntentIds, ["pi_old_hold"]);
  const promotedReservation = await db.get(additionHold._id);
  assert.equal(promotedReservation.status, "confirmed", "the addition hold becomes confirmed stock");
  assert.equal(promotedReservation.externalRef, undefined, "the temporary addition marker is removed so later rental operations can reconcile the stock");
  const sources = await load(
    "convex/lib/rentalPaymentSources.ts",
  ).rentalPaymentSources(ctx, b);
  assert.deepEqual(
    sources.map((x) => x.paymentIntentId),
    ["pi_base", "pi_added"],
  );
  assert.equal(sources[1].paymentIntentId, "pi_added", "the amendment payment remains a distinct, independently reconciled payment source");
  const renterBookings = await accounts.myBookings.handler(ctx, { token: "addition-renter" });
  const amendedRental = renterBookings.find((row) => row._id === b._id);
  assert.equal(amendedRental.lineItems.length, 2, "the renter booking list shows the added item on the existing rental");
  assert.equal(amendedRental.lineItems[1].title, r.title, "the new listing is presented as part of the amended rental");
  const originalRentalId = b._id;
  const freshCheckout = await bookings.createPending.handler(ctx, {
    customerEmail: account.email,
    customerName: "Independent Checkout Renter",
    billingAddress: "Example Street, London",
    checkoutPhotoCapabilityHash: stagePhoto(harness, account.email).capabilityHash,
    phone: '+447700900123',
    fulfilment: "pickup",
    pickupTime: "10:00",
    returnTime: "18:00",
    deliveryFee: 0,
    lineItems: [{ listingId: extraListing._id, title: extraListing.title, start, end, qty: 1, lineTotal: 1 }],
    subtotal: 1,
    depositAmount: 0,
    total: 1,
    expectedTotalDue: 1,
    currency: "GBP",
    securityPolicyVersion: security.currentRentalSecurityPolicy(process.env),
    savedCardLimit: security.cardLimitForPolicy(security.currentRentalSecurityPolicy(process.env), 200),
    agreementName: "Independent Checkout Renter",
    agreementDocs: legal.agreementsForSecurityPolicy(security.currentRentalSecurityPolicy(process.env)),
    securityHoldConsent: true,
    laterChargeConsent: true, lossTheftSavedCardConsent: true,
    agreementRequestId: "fixture-independent-rental-policy-0001",
  });
  assert.notEqual(freshCheckout.bookingId, originalRentalId, "a fresh checkout is not silently merged into another rental's signed invoice and payment history");
  assert.equal((await db.get(originalRentalId)).lineItems.length, 2, "a fresh checkout leaves the explicit amendment unchanged");
  const independentBooking = await db.get(freshCheckout.bookingId);
  assert.equal(independentBooking.lineItems.length, 1, "the independent checkout retains its own item and rental record");
  assert.equal(independentBooking.securityPolicyVersion, security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION, "fresh rentals use the selected v3 security agreement when the rollout flag is unset");
  assert.equal(independentBooking.savedCardLimit, 50, "a fresh £200 listing gets the v3 £50 future-claim limit");
  assert.equal(independentBooking.depositAmount ?? 0, 0);assert.equal(independentBooking.depositHoldAmount ?? 0, 0, "v3 does not take or reserve security money at checkout");
  assert.equal(
    sources.reduce((n, x) => n + x.securityPence, 0),
    Math.round(b.depositAmount * 100),
  );
  const pending = booking("pending_payment");
  pending.checkoutLineFunding=[{listingId:listing._id,start,end,qty:1,gross:60,discount:0,membershipCredit:0,accountCredit:0,card:60}];
  await bookings.placeHolds.handler(ctx,{bookingId:pending._id,ttlMs:60000});
  const draft = await state.prepare.handler(ctx, request(pending));
  await state.markSessionCreation.handler(ctx,{id:draft._id,creditOptIn:false,creditAppliedPence:0});
  const beforeSession = pending.stripeCheckoutSessionId;
  const pendingHolds = (tables.get("reservations") ?? []).filter(row => row.bookingId === pending._id && row.status === "hold");
  const beforeDeadlines = pendingHolds.map(row => row.holdExpiresAt);
  process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
  stockFence.state = "locked";
  await assert.rejects(state.bindSession.handler(ctx, { id: draft._id, sessionId: "cs_replacement", url: "https://checkout.stripe.com/test" }), /recovery is in progress/, "Binding a draft session cannot change stock while locked");
  assert.equal(pending.stripeCheckoutSessionId, beforeSession);
  assert.equal(draft.sessionId, undefined);
  assert.deepEqual(pendingHolds.map(row => row.holdExpiresAt), beforeDeadlines);
  stockFence.state = "open";
  stockState.lastSyncedAt=Date.now()-600000;
  await assert.rejects(state.bindSession.handler(ctx, { id: draft._id, sessionId: "cs_replacement", url: "https://checkout.stripe.com/test" }), /stock needs a fresh check/, "A draft payment session cannot bind against stale shared stock");
  assert.equal(draft.sessionId, undefined);
  assert.equal(pending.stripeCheckoutSessionId, beforeSession);
  putFreshSharedStock();
  await state.bindSession.handler(ctx, {
    id: draft._id,
    sessionId: "cs_replacement",
    url: "https://checkout.stripe.com/test",
  });
  assert.equal(pending.stripeCheckoutSessionId, "cs_replacement");
  assert.ok(pendingHolds.every(row => row.holdExpiresAt === draft.createdAt + 24 * 3600000));
  delete process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL;
  await state.markPaid.handler(ctx, {
    id: draft._id,
    paymentIntentId: "pi_replacement",
    amountPence:Math.round(((draft.baseTotal??0)+draft.lineTotal+draft.securityCharge+(draft.membershipFee??0))*100),
  });
  const draftAmount=pending.total,draftDeposit=pending.depositAmount,draftSession=pending.stripeCheckoutSessionId,draftPayment=draft.paymentIntentId,draftPaid=draft.cardPaidPence,draftDue=draft.cardDuePence,draftComplimentary=draft.complimentary;
  const draftReceipt={sessionId:draftSession,paymentIntentId:draftPayment,amountTotalPence:draftPaid,currency:'gbp',paymentStatus:'paid'};
  for(const invalidReceipt of [{...draftReceipt,sessionId:'cs_wrong'},{...draftReceipt,paymentIntentId:'pi_wrong'},{...draftReceipt,amountTotalPence:draftPaid-1},{...draftReceipt,currency:'usd'},{...draftReceipt,paymentStatus:'no_payment_required'}]){
    await assert.rejects(state.apply.handler(ctx,{id:draft._id,draftReceipt:invalidReceipt}),/verified draft payment receipt needs reconciliation/);assert.equal(pending.lineItems.length,1);assert.equal(pending.checkoutPaidAt,undefined);assert.equal(draft.paymentIntentId,draftPayment);
  }
  for(const invalidate of [()=>pending.total=draftAmount+1,()=>pending.depositAmount=draftDeposit+1,()=>pending.stripeCheckoutSessionId='cs_wrong',()=>draft.cardPaidPence=draftPaid-1,()=>{draft.cardDuePence=draftPaid-1;draft.cardPaidPence=draftPaid-1},()=>{draft.paymentIntentId=undefined;draft.complimentary=true}]){
    invalidate();await assert.rejects(state.apply.handler(ctx,{id:draft._id,draftReceipt}),/payment binding needs reconciliation/);assert.equal(pending.lineItems.length,1);Object.assign(pending,{total:draftAmount,depositAmount:draftDeposit,stripeCheckoutSessionId:draftSession});Object.assign(draft,{paymentIntentId:draftPayment,cardPaidPence:draftPaid,cardDuePence:draftDue,complimentary:draftComplimentary});
  }
  for(const invalidate of [()=>pending.creditApplied=10,()=>pending.creditApplied=draftAmount,()=>pending.membershipCreditApplied=10,()=>{draft.creditOptIn=true;draft.creditAppliedPence=1000}]){
    invalidate();await assert.rejects(state.apply.handler(ctx,{id:draft._id,draftReceipt}));assert.equal(pending.lineItems.length,1);assert.equal(pending.checkoutPaidAt,undefined);assert.equal(draft.paymentIntentId,draftPayment,'Credit review retains payment evidence');pending.creditApplied=undefined;pending.membershipCreditApplied=undefined;draft.creditOptIn=undefined;draft.creditAppliedPence=undefined;
  }
  const draftRows=(tables.get('reservations')??[]).filter(row=>row.bookingId===pending._id),baseHold=draftRows.find(row=>!row.externalRef),addedHold=draftRows.find(row=>row.externalRef===`addition:${draft._id}`),fingerprint=pending.stockHoldFingerprint;
  for(const invalidate of [()=>pending.stockHoldFingerprint=undefined,()=>baseHold.qty=2,()=>addedHold.qty=2,()=>addedHold.start+=86400000]){
    invalidate();await assert.rejects(state.apply.handler(ctx,{id:draft._id,draftReceipt}),/paid draft allocation needs reconciliation/);assert.equal(pending.lineItems.length,1);assert.equal(draft.paymentIntentId,draftPayment,'Uncertain allocation retains its paid evidence');pending.stockHoldFingerprint=fingerprint;baseHold.qty=1;addedHold.qty=1;addedHold.start=draft.start;
  }
  await state.apply.handler(ctx, { id: draft._id,draftReceipt });
  assert.equal(pending.fundingIdentityVersion,undefined,'legacy paid draft retains its legacy contract');
  assert.equal(pending.checkoutLineFunding.length,2);
  assert(pending.checkoutLineFunding.every(row=>row.lineInstanceId===undefined),'legacy funding is not assigned inferred identities');
  assert.equal(pending.checkoutPaymentAmountPence,draftPaid);assert.equal(pending.checkoutExpectedAmountPence,draftPaid);assert.equal(pending.checkoutLocalStockStatus,'allocated_local');
  await bookings.confirm.handler(ctx, {
    bookingId: pending._id,
    paymentIntentId: "pi_replacement",
  });
  const reservations = (tables.get("reservations") ?? []).filter(
    (x) => x.bookingId === pending._id,
  );
  assert.equal(
    reservations.length,
    2,
    "confirmation replaces every draft hold exactly once",
  );
  assert.equal(
    reservations.reduce((n, x) => n + x.qty, 0),
    2,
  );
  assert.equal(
    (
      await bookings.confirm.handler(ctx, {
        bookingId: pending._id,
        paymentIntentId: "pi_duplicate_checkout",
      })
    ).duplicatePayment,
    true,
    "a different paid checkout is identified for its own refund",
  );
  assert.equal(
    (
      await load("convex/lib/rentalPaymentSources.ts").rentalPaymentSources(
        ctx,
        pending,
      )
    ).length,
    1,
    "replacement is original payment, never counted twice",
  );
  const preserve = booking("pending_payment");
  const old = put("reservations", {
    bookingId: preserve._id,
    inventoryUnitId: unit._id,
    listingId: listing._id,
    qty: 1,
    start,
    end,
    status: "hold",
    source: "site",
  });
  const abandoned = await state.prepare.handler(ctx, request(preserve));
  await state.close.handler(ctx, {
    id: abandoned._id,
    refunded: false,
    preserveBooking: true,
  });
  assert.equal(preserve.status, "pending_payment");
  assert.ok(await db.get(old._id));
  assert.equal(preserve.activeAdditionId, undefined);
  const blocked = booking();
  blocked.cancellationDecision = { kind: "full_refund", createdAt: Date.now() };
  await assert.rejects(
    state.prepare.handler(ctx, request(blocked)),
    /cannot accept/,
  );
  const bad = booking();
  unit.quantityOwned = undefined;
  await assert.rejects(state.prepare.handler(ctx, request(bad)), /capacity/);
  unit.quantityOwned = 10;
  const job = put("rental_refunds", {
    bookingId: b._id,
    status: "prepared",
    amountPence: 6000,
    reason: "Split payment refund",
    allocations: [
      { paymentIntentId: "pi_base", amountPence: 3000 },
      { paymentIntentId: "pi_added", amountPence: 3000 },
    ],
  });
  await ops.recordRefundPart.handler(ctx, {
    id: job._id,
    paymentIntentId: "pi_base",
    stripeRefundId: "re_base",
    status: "succeeded",
  });
  assert.equal(job.status, "prepared");
  await ops.recordRefundPart.handler(ctx, {
    id: job._id,
    paymentIntentId: "pi_added",
    stripeRefundId: "re_added",
    status: "pending",
  });
  assert.equal(job.status, "pending");
  await ops.recordRefundPart.handler(ctx, {
    id: job._id,
    paymentIntentId: "pi_added",
    stripeRefundId: "re_added",
    status: "succeeded",
  });
  assert.equal(job.status, "succeeded");
  await ops.recordRefundPart.handler(ctx, {
    id: job._id,
    paymentIntentId: "pi_added",
    stripeRefundId: "re_added",
    status: "pending",
  });
  assert.equal(job.status, "succeeded");
  const memberUnit=put("inventory_units",{name:"Member kit",quantityOwned:4}),memberListing=put("listings",{title:"Member lens",active:true,pricing:{daily:30},depositAmount:100,components:[{inventoryUnitId:memberUnit._id,qty:1}]});
  const memberBooking=booking("pending_payment");Object.assign(memberBooking,{subtotal:60,total:60,depositAmount:0,securityWaiverReason:"new_paid_membership",fundingIdentityVersion:"line-id-v1",lineItems:[{lineInstanceId:"7c33a453-3a94-41e4-915b-90f0c3407232",listingId:memberListing._id,title:"Member lens",qty:1,start,end,lineTotal:60}],checkoutLineFunding:[{lineInstanceId:"7c33a453-3a94-41e4-915b-90f0c3407232",listingId:memberListing._id,start,end,qty:1,gross:60,discount:0,membershipCredit:0,accountCredit:0,card:60}]});
  await bookings.placeHolds.handler(ctx,{bookingId:memberBooking._id,ttlMs:60000});
  const membership=put("membership_checkouts",{accountId:account._id,tier:"plus",intro:"credit",state:"open",bookingId:memberBooking._id,sessionId:"cs_original",sessionParams:JSON.stringify({mode:"subscription",customer:"cus_member",line_items:[{price_data:{unit_amount:6000,currency:"gbp"},quantity:1},{price:"price_starter",quantity:1}],metadata:{membershipTier:"plus",membershipFeePence:"1900"}})});memberBooking.membershipCheckoutId=membership._id;
  const membershipPreview=await state.preview.handler(ctx,{...request(memberBooking),listingId:memberListing._id});assert.equal(membershipPreview.ok,true);assert.equal(membershipPreview.securityCharge,25,"a newly subscribed checkout cannot waive security before its first paid invoice");
  const edited=await state.prepare.handler(ctx,{...request(memberBooking),listingId:memberListing._id,expectedQuote:membershipPreview.quoteSnapshot});assert.equal(edited.membershipFee,19);assert.equal(edited.membershipCheckoutId,membership._id);assert.equal(edited.securityCharge,25,"admin prepare uses the same non-waiver quote as preview");assert.equal(edited.holdTotal,100);
  await state.markSessionCreation.handler(ctx,{id:edited._id,creditOptIn:false,creditAppliedPence:0});
  await state.bindSession.handler(ctx,{id:edited._id,sessionId:"cs_member_edit",url:"https://checkout.stripe.com/member-edit"});assert.equal(membership.sessionId,"cs_member_edit");assert.equal(memberBooking.stripeCheckoutSessionId,"cs_member_edit");
  const memberPaid=Math.round(((edited.baseTotal??0)+edited.lineTotal+edited.securityCharge+edited.membershipFee)*100);await state.markPaid.handler(ctx,{id:edited._id,paymentIntentId:"pi_combined_invoice",amountPence:memberPaid});await state.apply.handler(ctx,{id:edited._id,draftReceipt:{sessionId:'cs_member_edit',paymentIntentId:'pi_combined_invoice',amountTotalPence:memberPaid,currency:'gbp',paymentStatus:'paid'}});
  assert.equal(memberBooking.total,145);assert.equal(memberBooking.rentalPaidPence,14500,"rental refund cap excludes the recurring fee");assert.equal(memberBooking.depositAmount,25);assert.equal(memberBooking.lineItems.length,2);
  assert.deepEqual(memberBooking.checkoutLineFunding.map(row=>row.lineInstanceId),memberBooking.lineItems.map(row=>row.lineInstanceId),'paid draft addition binds both funding rows to their actual items');
  await state.apply.handler(ctx,{id:edited._id,draftReceipt:{sessionId:'cs_member_edit',paymentIntentId:'pi_combined_invoice',amountTotalPence:memberPaid,currency:'gbp',paymentStatus:'paid'}});
  assert.deepEqual(memberBooking.checkoutLineFunding.map(row=>row.lineInstanceId),memberBooking.lineItems.map(row=>row.lineInstanceId),'draft addition replay retains bindings');
  memberBooking.status='cancelled';

  const legacyUnit=put("inventory_units",{name:"Legacy accepted kit",quantityOwned:3}),legacyListing=put("listings",{title:"Legacy accepted lens",active:true,pricing:{daily:40},depositAmount:600,components:[{inventoryUnitId:legacyUnit._id,qty:1}]});
  const legacyAccepted=booking("confirmed");Object.assign(legacyAccepted,{guestEmail:"legacy-waiver@rental-test.invalid",subtotal:80,total:80,depositAmount:0,depositHoldAmount:0,securityPolicyVersion:"2026-10-refundable-assessment-v2",securityWaiverReason:"paid_membership",lineItems:[{listingId:legacyListing._id,title:legacyListing.title,qty:1,start,end,lineTotal:80}],replacementValues:[{listingId:legacyListing._id,unitPence:60000}]});
  put("reservations",{bookingId:legacyAccepted._id,listingId:legacyListing._id,inventoryUnitId:legacyUnit._id,qty:1,start,end,status:"confirmed",source:"site"});
  const originalTerms={total:legacyAccepted.total,depositAmount:legacyAccepted.depositAmount,reason:legacyAccepted.securityWaiverReason,lineItems:JSON.stringify(legacyAccepted.lineItems)};
  const legacyPreview=await state.preview.handler(ctx,{...request(legacyAccepted),listingId:legacyListing._id});assert.equal(legacyPreview.ok,true);assert.equal(legacyPreview.securityCharge,50,"a new addition with a legacy waiver label quotes standard security for the new total");
  const legacyAddition=await state.prepare.handler(ctx,{...request(legacyAccepted),listingId:legacyListing._id,expectedQuote:legacyPreview.quoteSnapshot});assert.equal(legacyAddition.securityCharge,50);
  assert.deepEqual({total:legacyAccepted.total,depositAmount:legacyAccepted.depositAmount,reason:legacyAccepted.securityWaiverReason,lineItems:JSON.stringify(legacyAccepted.lineItems)},originalTerms,"new add-on security does not retroactively reprice or rewrite an accepted booking's signed line items");

  const earned=put("accounts",{email:"earned-addition@rental-test.invalid",membershipActive:true,membershipTier:"plus",membershipStatus:"active",membershipPaidThrough:Date.now()+30*86400000,stripeSubscriptionId:"sub_earned_addition"});
  const loyaltyCtx={...ctx,storage:{getUrl:async()=>null}};
  const assignedEncore=put("accounts",{email:"assigned-addition@rental-test.invalid",adminEncoreLevel:2});
  const assignedBooking=booking();Object.assign(assignedBooking,{accountId:assignedEncore._id,guestEmail:assignedEncore.email});
  const assignedPreview=await state.preview.handler(loyaltyCtx,{...request(assignedBooking),listingId:memberListing._id});
  assert.equal(assignedPreview.benefitKind,"loyalty","an admin-assigned Encore tier is recognized by the chat addition quote without a completed-rental marker");
  assert.equal(assignedPreview.benefitSaving,2.4);
  assert.equal(assignedPreview.lineTotal,57.6);
  const assignedProgress=await load("convex/lib/loyalty.ts").loyaltyProgress(ctx,assignedEncore);
  assert.equal(assignedProgress.completed,0,"granting a manual benefit does not fabricate earned rentals");
  for(let index=0;index<3;index++){
    const historicalEnd=dateLabel(Date.now()-(index+3)*86400000),actualReturnedAt=londonRentalInstant(historicalEnd,"20:00");
    const inspection=[{key:"legacy:0:0",title:memberListing.title,condition:"good",details:"",openCase:false}],paidAt=actualReturnedAt-2*86400000;
    const historical=put("bookings",{accountId:earned._id,guestEmail:earned.email,status:"returned",stripeCheckoutSessionId:`cs-earned-addition-${index}`,stripePaymentIntentId:`pi-earned-addition-${index}`,paidConfirmedAt:paidAt,checkoutPaidAt:paidAt,checkoutPaymentAmountPence:6000,checkoutExpectedAmountPence:6000,checkoutPaymentCurrency:"GBP",checkoutPaymentStatus:"paid",rentalPaidPence:6000,pickedUpAt:londonRentalInstant(historicalEnd-86400000,"09:00"),lineItems:[{listingId:memberListing._id,title:memberListing.title,qty:1,start:historicalEnd-86400000,end:historicalEnd,lineTotal:60}],idVerifyStatus:"verified",currency:"GBP",depositAmount:0,depositHoldAmount:0,total:60,subtotal:60,actualReturnedAt,returnDecision:{actualReturnedAt,chargeLate:false,damageKept:0,depositKept:0,inspection},returnStatement:{actualReturnedAt,inspection,rentalRefunded:0,securityPaid:0,securityRefunded:0,holdStatus:"not_applicable",damageTotal:0,damageFromHold:0,lateAssessed:0,lateWaived:0}});
    put("reviews",{source:"native",authorAccountId:earned._id,verifiedBookingId:historical._id,rating:5,text:"A clear review of this completed rental."});
  }
  const earnedBooking=booking();Object.assign(earnedBooking,{accountId:earned._id,guestEmail:earned.email});
  const earnedArgs={...request(earnedBooking),listingId:memberListing._id};
  const earnedPreview=await state.preview.handler(loyaltyCtx,earnedArgs);
  assert.equal(earnedPreview.ok,true);
  assert.equal(earnedPreview.benefitKind,"loyalty");
  assert.equal(earnedPreview.benefitSaving,6,"earned Encore beats an active Starter subscription with no rental discount after linked native reviews");
  assert.equal(earnedPreview.undiscountedLineTotal,60);
  assert.equal(earnedPreview.lineTotal,54,"the displayed add-on quote is net of Encore");
  const paidMember=put("accounts",{email:"paid-member-addition@rental-test.invalid",membershipActive:true,membershipTier:"pro",membershipStatus:"active",membershipPaidThrough:Date.now()+30*86400000,stripeSubscriptionId:"sub_paid_member_addition"});
  for(let index=0;index<3;index++){
    const historicalEnd=dateLabel(Date.now()-(index+3)*86400000),actualReturnedAt=londonRentalInstant(historicalEnd,"20:00");
    const inspection=[{key:"legacy:0:0",title:memberListing.title,condition:"good",details:"",openCase:false}],paidAt=actualReturnedAt-2*86400000;
    const historical=put("bookings",{accountId:paidMember._id,guestEmail:paidMember.email,status:"returned",stripeCheckoutSessionId:`cs-pro-earned-addition-${index}`,stripePaymentIntentId:`pi-pro-earned-addition-${index}`,paidConfirmedAt:paidAt,checkoutPaidAt:paidAt,checkoutPaymentAmountPence:6000,checkoutExpectedAmountPence:6000,checkoutPaymentCurrency:"GBP",checkoutPaymentStatus:"paid",rentalPaidPence:6000,pickedUpAt:londonRentalInstant(historicalEnd-86400000,"09:00"),lineItems:[{listingId:memberListing._id,title:memberListing.title,qty:1,start:historicalEnd-86400000,end:historicalEnd,lineTotal:60}],idVerifyStatus:"verified",currency:"GBP",depositAmount:0,depositHoldAmount:0,total:60,subtotal:60,actualReturnedAt,returnDecision:{actualReturnedAt,chargeLate:false,damageKept:0,depositKept:0,inspection},returnStatement:{actualReturnedAt,inspection,rentalRefunded:0,securityPaid:0,securityRefunded:0,holdStatus:"not_applicable",damageTotal:0,damageFromHold:0,lateAssessed:0,lateWaived:0}});
    put("reviews",{source:"native",authorAccountId:paidMember._id,verifiedBookingId:historical._id,rating:5,text:"A clear review of this completed rental."});
  }
  const today=dateLabel(Date.now());
  const weekendStart=today+((5-new Date(today).getUTCDay()+7)%7+7)*86400000;
  const weekendWindow={start:weekendStart,end:weekendStart+86400000};
  const paidMemberBooking=booking();Object.assign(paidMemberBooking,{accountId:paidMember._id,guestEmail:paidMember.email,weekendCapUsedPence:0});
  const paidMemberPreview=await state.preview.handler(loyaltyCtx,{...request(paidMemberBooking),listingId:memberListing._id,...weekendWindow});
  assert.equal(paidMemberPreview.benefitKind,"weekend");
  assert.equal(paidMemberPreview.benefitSaving,30,"the Pro weekend saving beats earned 10% Encore (£6) on the same chat addition");
  assert.equal(paidMemberPreview.lineTotal,30);
  putFreshSharedStock();
  paidMember.emailVerifiedAt=Date.now()-1000;
  put("sessions",{accountId:paidMember._id,token:"capped-extension-renter",expiresAt:Date.now()+86400000});
  const extensionState=load("convex/rentalExtensions.ts");
  const {start:cappedStart,end:cappedEnd}=weekendWindow;
  const cappedBooking=booking();Object.assign(cappedBooking,{accountId:paidMember._id,guestEmail:paidMember.email,weekendCapUsedPence:9000,paidConfirmedAt:Date.now()-1,verificationProvider:"didit",idVerifyStatus:"verified",idVerificationSource:"didit",idVerifiedAt:Date.now()-1000,verificationChecks:{identity:"approved",selfie:"approved",address:"approved"},pickupTime:"09:00",returnTime:"17:00",lineItems:[{listingId:listing._id,title:listing.title,qty:1,start:cappedStart-2*86400000,end:cappedStart-86400000,lineTotal:60}]});
  put("reservations",{bookingId:cappedBooking._id,listingId:listing._id,inventoryUnitId:unit._id,qty:1,start:cappedStart-2*86400000,end:cappedStart-86400000,status:"confirmed",source:"site"});
  const approvedAt=cappedBooking.idVerifiedAt;
  cappedBooking.idVerifiedAt=Date.now()-89*86400000;
  assert.equal((await extensionState.quote.handler(loyaltyCtx,{token:"capped-extension-renter",bookingId:cappedBooking._id,extraDays:2,lineItemIndexes:[0]})).available,false,"an approval expiring before pickup cannot authorize an extension");
  cappedBooking.idVerifiedAt=approvedAt;
  cappedBooking.pickupTime=undefined;
  assert.equal((await extensionState.quote.handler(loyaltyCtx,{token:"capped-extension-renter",bookingId:cappedBooking._id,extraDays:2,lineItemIndexes:[0]})).available,false,"a missing pickup time cannot bypass verification coverage");
  cappedBooking.pickupTime="09:00";
  const originalExtension=await extensionState.quote.handler(loyaltyCtx,{token:"capped-extension-renter",bookingId:cappedBooking._id,extraDays:2,lineItemIndexes:[0]});
  assert.equal(originalExtension.available,true,originalExtension.reason);
  assert.equal(originalExtension.benefitSaving,10,"the extension initially sees the remaining £10 allowance");
  const cappedArgs={...request(cappedBooking),listingId:memberListing._id,start:cappedStart,end:cappedEnd};
  const cappedPreview=await state.preview.handler(loyaltyCtx,cappedArgs);
  assert.equal(cappedPreview.benefitKind,"weekend");
  assert.equal(cappedPreview.benefitSaving,10,"the quote uses only the remaining weekend allowance across the rental");
  const cappedAddition=await state.prepare.handler(loyaltyCtx,{...cappedArgs,expectedQuote:cappedPreview.quoteSnapshot});
  await state.markPaid.handler(loyaltyCtx,{id:cappedAddition._id,paymentIntentId:"pi_cap_test",amountPence:Math.round((cappedAddition.lineTotal+cappedAddition.securityCharge)*100)});
  await state.bindHold.handler(loyaltyCtx,{id:cappedAddition._id,intentId:"pi_cap_hold",status:"held",expiresAt:Date.now()+7*86400000});
  assert.equal((await state.apply.handler(loyaltyCtx,{id:cappedAddition._id})).applied,true);
  assert.equal(cappedBooking.weekendCapUsedPence,10000,"settlement consumes the remainder atomically");
  const extensionAfterAddition=await extensionState.quote.handler(loyaltyCtx,{token:"capped-extension-renter",bookingId:cappedBooking._id,extraDays:2,lineItemIndexes:[0]});
  assert.equal(extensionAfterAddition.available,true,extensionAfterAddition.reason);
  assert.notEqual(extensionAfterAddition.benefitKind,"weekend","a settled addition prevents another weekend saving on an extension");
  assert.equal(extensionAfterAddition.benefitSaving,6,"the larger available Encore benefit still applies to the extension");
  await assert.rejects(extensionState.request.handler(loyaltyCtx,{token:"capped-extension-renter",bookingId:cappedBooking._id,requestKey:"stale-after-addition-0001",extraDays:2,lineItemIndexes:[0],expectedAmount:originalExtension.priceDelta,expectedBase:originalExtension.baseLines,requestedReturnTime:"16:00"}),/rental or quote changed/i,"a quote from before the addition cannot be accepted after settlement");
  await state.apply.handler(loyaltyCtx,{id:cappedAddition._id});
  assert.equal(cappedBooking.weekendCapUsedPence,10000,"settlement replay does not consume allowance twice");
  const exhaustedPreview=await state.preview.handler(loyaltyCtx,{...request(cappedBooking),listingId:memberListing._id});
  assert.equal(exhaustedPreview.ok,true,exhaustedPreview.reason);
  assert.equal(exhaustedPreview.benefitKind,"loyalty","Encore remains available when the weekend cap is exhausted");
  const legacyBenefitBooking=booking();Object.assign(legacyBenefitBooking,{accountId:paidMember._id,guestEmail:paidMember.email});
  const legacyBenefitPreview=await state.preview.handler(loyaltyCtx,{...request(legacyBenefitBooking),listingId:memberListing._id,...weekendWindow});
  assert.equal(legacyBenefitPreview.ok,false,"unknown historical cap usage requires review instead of withholding or granting a fresh weekend allowance");
  assert.match(legacyBenefitPreview.reason,/weekend savings need review/i);
  const staleCapBooking=booking();Object.assign(staleCapBooking,{accountId:paidMember._id,guestEmail:paidMember.email,weekendCapUsedPence:9000});
  const staleCapAddition=await state.prepare.handler(loyaltyCtx,{...request(staleCapBooking),listingId:memberListing._id,...weekendWindow});
  await state.markPaid.handler(loyaltyCtx,{id:staleCapAddition._id,paymentIntentId:"pi_stale_cap_test",amountPence:Math.round((staleCapAddition.lineTotal+staleCapAddition.securityCharge)*100)});
  await state.bindHold.handler(loyaltyCtx,{id:staleCapAddition._id,intentId:"pi_stale_cap_hold",status:"held",expiresAt:Date.now()+86400000});
  staleCapBooking.weekendCapUsedPence=10000;
  assert.deepEqual(await state.apply.handler(loyaltyCtx,{id:staleCapAddition._id}),{closed:true},"a changed allowance closes settlement for withdrawal without attaching items");
  assert.equal(staleCapBooking.lineItems.length,1);
  const unpaidMember=put("accounts",{email:"unpaid-member-addition@rental-test.invalid",membershipActive:true,membershipTier:"pro",membershipStatus:"incomplete",membershipPaidThrough:Date.now()+30*86400000,stripeSubscriptionId:"sub_unpaid_member_addition"});
  const unpaidMemberBooking=booking();Object.assign(unpaidMemberBooking,{accountId:unpaidMember._id,guestEmail:unpaidMember.email});
  const unpaidMemberPreview=await state.preview.handler(loyaltyCtx,{...request(unpaidMemberBooking),listingId:memberListing._id,...weekendWindow});
  assert.equal(unpaidMemberPreview.benefitKind,"none","an unpaid/incomplete subscription cannot unlock checkout perks");
  assert.equal(unpaidMemberPreview.lineTotal,60);
  const trialMember=put("accounts",{email:"trial-member-addition@rental-test.invalid",membershipActive:true,membershipTier:"pro",membershipStatus:"trialing",membershipTrialEnd:Date.now()+7*86400000,stripeSubscriptionId:"sub_trial_member_addition"});
  const trialBooking=booking("pending_payment");Object.assign(trialBooking,{accountId:trialMember._id,guestEmail:trialMember.email});trialMember.membershipPerksPendingBookingId=trialBooking._id;
  const trialPreview=await state.preview.handler(loyaltyCtx,{...request(trialBooking),listingId:memberListing._id,...weekendWindow});
  assert.equal(trialPreview.benefitKind,"none","the free starter trial cannot discount its first rental while checkout perks are pending");
  assert.equal(trialPreview.lineTotal,60);
  const earnedBookingTwoItems=booking();Object.assign(earnedBookingTwoItems,{accountId:earned._id,guestEmail:earned.email});
  const earnedArgsTwoItems={...request(earnedBookingTwoItems),listingId:memberListing._id,qty:2};
  const earnedTwoItemPreview=await state.preview.handler(loyaltyCtx,earnedArgsTwoItems);
  assert.equal(earnedTwoItemPreview.benefitKind,"loyalty");
  assert.equal(earnedTwoItemPreview.undiscountedLineTotal,120);
  assert.equal(earnedTwoItemPreview.benefitSaving,12,"Encore applies once to the aggregate quantity, without multiplying or losing the discount");
  assert.equal(earnedTwoItemPreview.lineTotal,108);
  const earnedPrepared=await state.prepare.handler(loyaltyCtx,{...earnedArgsTwoItems,expectedSnapshot:earnedTwoItemPreview.snapshot,expectedQuote:earnedTwoItemPreview.quoteSnapshot});
  assert.equal(earnedPrepared.qty,2);
  assert.equal(earnedPrepared.lineTotal,108,"the prepared payment record preserves the discounted multi-item total");
  assert.equal(earnedPrepared.benefitSaving,12);
  earnedPrepared.title += ' | tags: internal search';
  let stripeParams, simulateLostResponse=true, staleSession;const additionKeys=[];
  class StripeFixture{checkout={sessions:{create:async(params,options)=>{stripeParams=params;additionKeys.push(options.idempotencyKey);if(simulateLostResponse){simulateLostResponse=false;throw Error("Synthetic lost provider response");}return{id:"cs_test_earned_addition",url:"https://checkout.stripe.com/c/pay/cs_test_earned_addition",status:"open",payment_status:"unpaid",mode:params.mode,currency:"gbp",amount_total:params.line_items[0].price_data.unit_amount,metadata:params.metadata}},retrieve:async(id)=>{if(staleSession?.id===id)return staleSession;throw Error("Unexpected session retrieval")},list:async function*(){}}};}
  setMock("stripe",{__esModule:true,default:StripeFixture});
  const additionActions=load("convex/rentalAdditions.ts");
  const paymentCtx={...loyaltyCtx,runQuery:async(ref,args)=>{
    if(ref==="rentalAdditionState.existing")return state.existing.handler(loyaltyCtx,args);
    if(ref==="rentalAdditionState.context")return state.context.handler(loyaltyCtx,args);
    if(ref==="rentalOperations.refundContext")return ops.refundContext.handler(loyaltyCtx,args);
    throw Error("unexpected query "+ref);
  },runMutation:async(ref,args)=>{
    if(ref==="adminAuth.assertAdminInternal")return;
    if(ref==="rentalAdditionState.prepare")return state.prepare.handler(loyaltyCtx,args);
    if(ref==="rentalAdditionState.bindSession")return state.bindSession.handler(loyaltyCtx,args);
    if(ref==="rentalAdditionState.markSessionCreation")return state.markSessionCreation.handler(loyaltyCtx,args);
    throw Error("unexpected mutation "+ref);
  }};
  process.env.STRIPE_SECRET_KEY="sk_test_fixture";
  put("sessions",{accountId:earned._id,token:"earned-addition-renter",expiresAt:Date.now()+86400000});
  await assert.rejects(additionActions.start.handler(paymentCtx,{...earnedArgsTwoItems,expectedSnapshot:earnedTwoItemPreview.snapshot,expectedQuote:earnedTwoItemPreview.quoteSnapshot}),/lost provider response/);
  assert.equal(earnedPrepared.sessionCreationPending,true,"an uncertain provider response keeps the checkout-creation lock");
  await assert.rejects(state.selectAccountCredit.handler(loyaltyCtx,{token:"earned-addition-renter",bookingId:earnedBookingTwoItems._id,additionId:earnedPrepared._id}),/existing card payment is being checked/,"credit cannot be selected while the earlier card checkout may exist");
  const paymentLink=await additionActions.start.handler(paymentCtx,{...earnedArgsTwoItems,expectedSnapshot:earnedTwoItemPreview.snapshot,expectedQuote:earnedTwoItemPreview.quoteSnapshot});
  assert.deepEqual(additionKeys,[additionKeys[0],additionKeys[0]],"lost-response retry uses the same Stripe idempotency key");assert.equal(earnedPrepared.sessionCreationPending,false);
  assert.equal(paymentLink.url,"https://checkout.stripe.com/c/pay/cs_test_earned_addition");
  assert.equal(stripeParams.line_items[0].price_data.unit_amount,Math.round((earnedPrepared.lineTotal+earnedPrepared.securityCharge)*100),"Stripe authorizes exactly the net discounted rental amount plus separately quoted security");
  assert.match(stripeParams.line_items[0].price_data.product_data.description,/Encore · 10% rental saving/);
  assert.match(stripeParams.line_items[0].price_data.product_data.description,/£12.00/);
  assert.doesNotMatch(stripeParams.line_items[0].price_data.product_data.description,/tags: internal search/i,'Stripe description hides internal search tags');
  const offerMessage=(tables.get("messages")??[]).find(message=>message.bookingId===earnedBookingTwoItems._id&&message.meta?.kind==="paylink");
  assert.doesNotMatch(offerMessage.text,/tags: internal search/i,'Addition offer hides internal search tags');
  assert.match(earnedPrepared.title,/tags: internal search/,'Stored addition retains its original title');
  assert.equal(offerMessage.meta.amount,earnedPrepared.lineTotal+earnedPrepared.securityCharge);
  assert.equal(offerMessage.meta.benefitSaving,12,"the chat payment offer shows the same aggregate saving as the stored and charged quote");

  // Addition credit is an explicit reservation and is consumed only at the shared apply boundary.
  const {SETUP_INTENT_SECURITY_POLICY_VERSION}=load("shared/rentalSecurity.ts");
  const creditUnit=put("inventory_units",{name:"Account-credit add-on",quantityOwned:10});
  const creditListing=put("listings",{title:"Account-credit add-on",active:true,pricing:{daily:30},depositAmount:0,components:[{inventoryUnitId:creditUnit._id,qty:1}]});
  const partialAccount=put("accounts",{email:"addition-credit@rental-test.invalid",emailVerifiedAt:Date.now()-1000});put("sessions",{accountId:partialAccount._id,token:"addition-credit-renter",expiresAt:Date.now()+86400000});
  const partialBooking=booking();Object.assign(partialBooking,{accountId:partialAccount._id,guestEmail:partialAccount.email,securityPolicyVersion:SETUP_INTENT_SECURITY_POLICY_VERSION,depositAmount:0,depositHoldAmount:0,lineItems:[{listingId:listing._id,title:"Lens kit",qty:1,start,end,lineTotal:60}]});
  const partialCredit=put("credits",{accountId:partialAccount._id,kind:"refund",currency:"GBP",amount:5,remaining:5,reason:"rental_refund",createdAt:Date.now(),expiresAt:Date.now()+86400000,status:"active"});
  const partialArgs={token,bookingId:partialBooking._id,requestId:`request-addition-credit-${partialBooking._id}`,listingId:creditListing._id,qty:1,reason:"Renter requested an extra item"};
  const partialPrepared=await state.prepare.handler(ctx,partialArgs);
  const renterCreditChoice=await state.selectAccountCredit.handler(ctx,{token:"addition-credit-renter",bookingId:partialBooking._id,additionId:partialPrepared._id});
  staleSession={id:"cs_stale_card_only",status:"complete",payment_status:"paid",currency:"gbp",amount_total:Math.round(partialPrepared.lineTotal*100),metadata:{rentalAdditionId:partialPrepared._id}};
  await assert.rejects(additionActions.finalizePaid.handler(paymentCtx,{id:partialPrepared._id,sessionId:staleSession.id}),/payment has not completed/i,"a stale card-only link cannot apply after credit is selected");assert.equal(partialCredit.remaining,5);
  const partialCardDuePence=Math.round(partialPrepared.lineTotal*100)-500;
  assert.equal(renterCreditChoice.creditAppliedPence,500);assert.equal(renterCreditChoice.cardDuePence,partialCardDuePence,"card remainder is calculated from the saved add-on quote");assert.equal(partialCredit.remaining,5,"selected credit stays reserved until the payment and item attachment commit");
  await state.markPaid.handler(ctx,{id:partialPrepared._id,paymentIntentId:"pi_addition_credit_partial",amountPence:partialCardDuePence});
  const partialReservation=(tables.get("rental_credit_reservations")??[]).find(row=>row.operationType==="addition"&&row.operationId===String(partialPrepared._id));
  const reservationBooking=partialReservation.bookingId,storedReservationId=partialPrepared.creditReservationId;
  partialReservation.bookingId="other-booking";
  await assert.rejects(state.apply.handler(ctx,{id:partialPrepared._id}),/account-credit allocation/,"another booking's reservation cannot fund an addition");
  assert.equal(partialCredit.remaining,5);assert.equal(partialBooking.lineItems.length,1);
  partialReservation.bookingId=reservationBooking;partialPrepared.creditReservationId="other-reservation";
  await assert.rejects(state.apply.handler(ctx,{id:partialPrepared._id}),/account-credit allocation/,"the saved reservation identity must match");
  assert.equal(partialCredit.remaining,5);assert.equal(partialBooking.lineItems.length,1);
  partialPrepared.creditReservationId=undefined;
  await assert.rejects(state.apply.handler(ctx,{id:partialPrepared._id}),/account-credit allocation/,"a missing reservation identity is not treated as legacy proof");
  partialPrepared.creditReservationId=storedReservationId;
  await db.delete(partialReservation._id);
  await assert.rejects(state.apply.handler(ctx,{id:partialPrepared._id}),/account-credit allocation/,"a deleted reservation cannot fund the addition");
  assert.equal(partialCredit.remaining,5);assert.equal(partialBooking.lineItems.length,1);
  put("rental_credit_reservations",partialReservation);
  await state.apply.handler(ctx,{id:partialPrepared._id});assert.equal(partialCredit.remaining,0,"the shared apply mutation consumes wallet credit after card payment");
  const partialSupplement=await state.supplementalInvoiceData.handler(ctx,{token:"addition-credit-renter",bookingId:partialBooking._id,additionId:partialPrepared._id});
  assert.equal(partialSupplement.cardPaidPence,partialCardDuePence,"the supplement shows the actual card remainder");
  assert.equal(partialSupplement.accountCreditAppliedPence,partialPrepared.creditAppliedPence,"the supplement separately records consumed account credit");
  assert.equal(partialSupplement.cardPaidPence+partialSupplement.accountCreditAppliedPence,partialSupplement.totalDuePence,"cash and credit reconcile to the invoice total");
  await db.patch(partialPrepared._id,{creditReservationId:undefined});
  assert.deepEqual(await state.supplementalInvoiceSummaries.handler(ctx,{token,bookingIds:[partialBooking._id]}),[]);
  assert.equal(await state.supplementalInvoiceData.handler(ctx,{token:"addition-credit-renter",bookingId:partialBooking._id,additionId:partialPrepared._id}),null);
  await db.patch(partialPrepared._id,{creditReservationId:storedReservationId});
  const partialCreditSources=await load("convex/lib/rentalPaymentSources.ts").rentalPaymentSources(ctx,partialBooking);
  assert(partialCreditSources.some(row=>row.paymentIntentId==="pi_addition_credit_partial"&&row.maxPaidPence===partialCardDuePence),"the add-on's refundable Stripe source is capped at cash actually paid");
  await state.apply.handler(ctx,{id:partialPrepared._id});assert.equal(partialCredit.remaining,0,"replayed item attachment cannot debit credit twice");

  const fullAccount=put("accounts",{email:"addition-full-credit@rental-test.invalid",emailVerifiedAt:Date.now()-1000});put("sessions",{accountId:fullAccount._id,token:"addition-full-credit-renter",expiresAt:Date.now()+86400000});
  const fullBooking=booking();Object.assign(fullBooking,{accountId:fullAccount._id,guestEmail:fullAccount.email,securityPolicyVersion:SETUP_INTENT_SECURITY_POLICY_VERSION,depositAmount:0,depositHoldAmount:0,lineItems:[{listingId:listing._id,title:"Lens kit",qty:1,start,end,lineTotal:60}]});
  const fullCredit=put("credits",{accountId:fullAccount._id,kind:"earned",currency:"GBP",amount:100,remaining:100,reason:"earned_credit",createdAt:Date.now(),expiresAt:Date.now()+86400000,status:"active"});
  const fullPrepared=await state.prepare.handler(ctx,{...partialArgs,bookingId:fullBooking._id,requestId:`request-addition-credit-${fullBooking._id}`});
  const fullChoice=await state.selectAccountCredit.handler(ctx,{token:"addition-full-credit-renter",bookingId:fullBooking._id,additionId:fullPrepared._id});
  assert.equal(fullChoice.cardDuePence,0,"full wallet coverage removes the card payment without changing the quoted rental value");
  await state.apply.handler(ctx,{id:fullPrepared._id});assert.equal((await db.get(fullPrepared._id)).status,"applied");assert.equal(fullCredit.remaining,100-fullPrepared.lineTotal,"only the exact item amount is spent; the excess balance stays available");
  const fullSupplement=await state.supplementalInvoiceData.handler(ctx,{token:"addition-full-credit-renter",bookingId:fullBooking._id,additionId:fullPrepared._id});
  assert.equal(fullSupplement.cardPaidPence,0,"a credit-only addition does not invent a card payment");
  assert.equal(fullSupplement.accountCreditAppliedPence,Math.round(fullPrepared.lineTotal*100),"the full credit payment remains separately recorded");
  await state.apply.handler(ctx,{id:fullPrepared._id});assert.equal(fullCredit.remaining,100-fullPrepared.lineTotal,"fully credit-funded retries are idempotent");

  const releasedAccount=put("accounts",{email:"addition-released-credit@rental-test.invalid"});put("sessions",{accountId:releasedAccount._id,token:"addition-released-credit-renter",expiresAt:Date.now()+86400000});
  const releasedBooking=booking();Object.assign(releasedBooking,{accountId:releasedAccount._id,guestEmail:releasedAccount.email,securityPolicyVersion:SETUP_INTENT_SECURITY_POLICY_VERSION,depositAmount:0,depositHoldAmount:0,lineItems:[{listingId:listing._id,title:"Lens kit",qty:1,start,end,lineTotal:60}]});
  const releasedCredit=put("credits",{accountId:releasedAccount._id,kind:"refund",currency:"GBP",amount:5,remaining:5,reason:"rental_refund",createdAt:Date.now(),expiresAt:Date.now()+86400000,status:"active"});
  const releasedPrepared=await state.prepare.handler(ctx,{...partialArgs,bookingId:releasedBooking._id,requestId:`request-addition-credit-${releasedBooking._id}`});
  await state.selectAccountCredit.handler(ctx,{token:"addition-released-credit-renter",bookingId:releasedBooking._id,additionId:releasedPrepared._id});
  const releaseReservation=(tables.get("rental_credit_reservations")??[]).find(row=>row.operationType==="addition"&&row.operationId===String(releasedPrepared._id));
  const releaseBookingId=releaseReservation.bookingId,releaseSavedId=releasedPrepared.creditReservationId;
  releaseReservation.bookingId="other-booking";
  await assert.rejects(state.close.handler(ctx,{id:releasedPrepared._id,refunded:false}),/account-credit allocation/);
  assert.equal(releaseReservation.state,"reserved");assert.equal(releasedBooking.activeAdditionId,releasedPrepared._id);
  releaseReservation.bookingId=releaseBookingId;releasedPrepared.creditReservationId="other-reservation";
  await assert.rejects(state.close.handler(ctx,{id:releasedPrepared._id,refunded:false}),/account-credit allocation/);
  assert.equal(releaseReservation.state,"reserved");
  releasedPrepared.creditReservationId=releaseSavedId;
  await state.close.handler(ctx,{id:releasedPrepared._id,refunded:false});
  assert.equal(releasedCredit.remaining,5,"closing an unpaid add-on releases its reserved wallet credit");
  const releasedReservation=(tables.get("rental_credit_reservations")??[]).find(row=>row.operationType==="addition"&&row.operationId===String(releasedPrepared._id));assert.equal(releasedReservation.state,"released");

  const verifiedAt=Date.now()-86400000,passExpiresAt=verifiedAt+90*86400000,mulanStart=new Date().setUTCHours(0,0,0,0)+3*86400000,mulanEnd=mulanStart+86400000;
  const mulanAccount=put("accounts",{email:"mulan-overlap@rental-test.invalid",name:"Mulan Example",address:"25 Whitcomb Street WC2H 7ER",emailVerifiedAt:verifiedAt-60000,renterPersonKey:"mulan-person-key"});
  const baseUnit=put("inventory_units",{name:"Mulan existing rental",quantityOwned:2}),baseListing=put("listings",{title:"Mulan existing camera",active:true,pricing:{daily:50},depositAmount:8000,components:[{inventoryUnitId:baseUnit._id,qty:1}]});
  const addonUnit=put("inventory_units",{name:"Mulan overlapping addition",quantityOwned:2}),addonListing=put("listings",{title:"Mulan added lens",active:true,pricing:{daily:25},depositAmount:3000,components:[{inventoryUnitId:addonUnit._id,qty:1}]});
  const capUnit=put("inventory_units",{name:"Mulan over-cap addition",quantityOwned:2}),capListing=put("listings",{title:"Mulan over-cap light",active:true,pricing:{daily:25},depositAmount:2000,components:[{inventoryUnitId:capUnit._id,qty:1}]});
  const mulanBooking=put("bookings",{...paidDiditFixture(mulanStart),accountId:mulanAccount._id,guestEmail:mulanAccount.email,status:"confirmed",securityPolicyVersion:SETUP_INTENT_SECURITY_POLICY_VERSION,subtotal:50,total:50,depositAmount:0,depositHoldAmount:0,stripePaymentIntentId:"pi_mulan_original",stripeCheckoutSessionId:"cs_mulan_original",verificationProvider:"didit",idVerificationSource:"didit",idVerifyStatus:"verified",agreementName:mulanAccount.name,billingAddress:mulanAccount.address,verificationChecks:{identity:"approved",selfie:"approved",address:"approved"},idVerifiedAt:verifiedAt,verificationExpiresAt:passExpiresAt,diditSessionId:"didit-mulan-original",renterPersonKey:mulanAccount.renterPersonKey,lineItems:[{listingId:baseListing._id,title:baseListing.title,qty:1,start:mulanStart,end:mulanEnd,lineTotal:50}]});
  mulanAccount.rentalVerification={sourceBookingId:mulanBooking._id,name:"mulan example",address:"25 whitcomb street wc2h 7er",verifiedAt,expiresAt:passExpiresAt};
  const passBefore={...mulanAccount.rentalVerification},bookingCountBefore=(tables.get("bookings")??[]).length;
  const mulanArgs={token,bookingId:mulanBooking._id,requestId:`mulan-addition-${mulanBooking._id}`,listingId:addonListing._id,qty:1,reason:"Attach overlapping paid kit item",start:mulanStart,end:mulanEnd};
  const mulanPreview=await state.preview.handler(ctx,mulanArgs);assert.equal(mulanPreview.ok,true,"a compatible addition can be quoted against the existing verified rental");
  const mulanPrepared=await state.prepare.handler(ctx,{...mulanArgs,expectedSnapshot:mulanPreview.snapshot,expectedQuote:mulanPreview.quoteSnapshot});
  await state.markPaid.handler(ctx,{id:mulanPrepared._id,paymentIntentId:"pi_mulan_addition",amountPence:Math.round((mulanPrepared.lineTotal+mulanPrepared.securityCharge)*100)});
  await state.apply.handler(ctx,{id:mulanPrepared._id});await state.apply.handler(ctx,{id:mulanPrepared._id});
  assert.equal(mulanPrepared.bookingId,mulanBooking._id,"the added line stays attached to the original rental");
  assert.equal(mulanBooking.lineItems.length,2,"replaying paid addition attaches the item once");
  assert.equal(mulanBooking.diditSessionId,"didit-mulan-original");assert.equal(mulanBooking.idVerifyStatus,"verified");assert.equal(mulanBooking.verificationExpiresAt,passExpiresAt,"adding kit preserves the original 90-day verification pass");
  assert.deepEqual(mulanAccount.rentalVerification,passBefore,"an item addition cannot restart the account's 90-day verification window");
  assert.equal((tables.get("bookings")??[]).length,bookingCountBefore,"a paid overlapping addition does not create a duplicate rental or Didit workflow");
  const mulanSources=await load("convex/lib/rentalPaymentSources.ts").rentalPaymentSources(ctx,mulanBooking);
  assert.deepEqual(mulanSources.map(source=>source.paymentIntentId),["pi_mulan_original","pi_mulan_addition"],"the item addition remains a separate card payment source");
  const capArgs={...mulanArgs,requestId:`mulan-over-cap-${mulanBooking._id}`,listingId:capListing._id};
  const capPreview=await state.preview.handler(ctx,capArgs);assert.equal(capPreview.ok,false);assert.match(capPreview.reason,/£12,000/,"the original rental plus its overlapping addition still obeys the inclusive per-person cap");
  await assert.rejects(state.prepare.handler(ctx,capArgs),/£12,000/);
  console.log(
    "PASS actual addition handlers: owner-only; saved retries; payment/hold prerequisites; one attachment; promoted hold ledger; draft stock exactly once; separate payment sources; original-payment race preserves history; scaled security preflight and paid revaluation; 90-day verification reuse; inclusive £12k overlapping-addition cap; missing stock rejected; split refund webhooks monotonic.",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
