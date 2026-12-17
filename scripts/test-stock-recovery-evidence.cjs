const assert = require('node:assert/strict');
const { load, db, put, setMock } = require('./lib/rentalTestHarness.cjs');
setMock('../shared/verificationSourceRollout',{SOURCE_LEVEL_FENCE_READY:true});
setMock('../../shared/verificationSourceRollout',{SOURCE_LEVEL_FENCE_READY:true});
const { webcrypto } = require('node:crypto');
if (!global.crypto) global.crypto = webcrypto;
const { inspect } = load('convex/stockRecoveryEvidence.ts');
const preflight = load('convex/stockRecoveryPreflight.ts');
const start = Date.UTC(2030, 0, 1), end = Date.UTC(2030, 0, 2), now = Date.now();
const unit = put('inventory_units', { active: true, rmv2ItemId: 'manager-lens' });
const listing = put('listings', { components: [{ inventoryUnitId: unit._id, qty: 1 }] });
const line = { listingId: listing._id, start, end, qty: 1 };
const doc = { kind: 'rental-agreement', version: 'v1' };
const snapshot = JSON.stringify({ format: 1, version: 'v1', signer: 'Renter', acceptedAt: now - 2000, documents: [{ ...doc, text: { sections: [] } }], particulars: { timeZone: 'Europe/London', lineItems: [line] } });
const booking = put('bookings', { status: 'pending_verification', verificationProvider: 'didit', rmv2Revision: 4, lineItems: [line], agreementSnapshot: snapshot, agreementName: 'Renter', agreementSignedAt: now - 2000, agreementDocs: [doc], checkoutPaidAt: now - 1000, stripeCheckoutSessionId: 'cs_fixture', stripePaymentIntentId: 'pi_fixture', checkoutPaymentStatus: 'paid', checkoutPaymentAmountPence: 5000, checkoutExpectedAmountPence: 5000, checkoutPaymentCurrency: 'gbp', currency: 'GBP' });
const risk = put('shared_stock_quarantine', { bookingId: booking._id, revision: 3, generation: 2, state: 'open', evidenceFingerprint: 'a'.repeat(64) });
put('shared_stock_quarantine_generation', { key: 'shared-stock', generation: 2 });
const reservation = put('reservations', { bookingId: booking._id, listingId: listing._id, inventoryUnitId: unit._id, source: 'site', status: 'hold', start, end, qty: 1 });
const args = { bookingId: booking._id, revision: 4, quarantineGeneration: 2 };
const run = () => inspect.handler({ db }, args);
(async () => {
  const first = await run();
  assert.equal(first.recoveryAuthorized, false);
  assert.match(first.evidenceFingerprint, /^[a-f0-9]{64}$/);
  assert.equal(first.windows[0].managerItemId, 'manager-lens');
  assert.deepEqual(await run(), first);
  Object.assign(reservation, { end: end + 86400000 + 3600000, endExclusive: true, turnaroundBufferMinutes: 60 });
  delete booking.verificationProvider;
  const pending = await run();
  const pendingWindow = pending.windows[0];
  const pendingReceipt = { version: 1, ok: true, operation: 'reserveRecoveryFirstImport', bookingId: booking._id, bookingRevision: 4, warningRevision: 3, warningFingerprint: 'a'.repeat(64), evidenceFingerprint: pending.evidenceFingerprint, basisFingerprint: pending.basisFingerprint, managerEpoch: 5, stockFingerprint: JSON.stringify([[pendingWindow.managerItemId, pendingWindow.start, pendingWindow.end, pendingWindow.quantity]]), replayed: false, reservesStock: true, recoveryAuthorized: false };
  process.env.SHARED_STOCK_RECOVERY_EXPERIMENTAL = 'true'; process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL = 'true';
  await preflightDummyRecord({ ...args, receipt: pendingReceipt });
  Object.assign(booking, { rmv2Revision: 5, status: 'active', verificationProvider: 'didit', paidConfirmedAt: now - 500, idVerifyStatus: 'verified', idVerificationSource: 'didit', idVerifiedAt: now - 700, verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' } });
  reservation.status = 'active';
  const successor = (await load('convex/rmv2_sync.ts').forRmv2SyncOne.handler({ db }, { bookingId: booking._id })).stockRecoveryReceipt;
  assert.equal(successor.version, 2); assert.equal(successor.priorBookingRevision, 4); assert.equal(successor.bookingRevision, 5);
  assert.equal(successor.priorEvidenceFingerprint, pending.evidenceFingerprint); assert.equal(successor.basisFingerprint, pending.basisFingerprint);
  const successorArgs = { bookingId: booking._id, revision: 5, quarantineGeneration: 2 };
  const identity = await load('convex/stockRecoveryEvidence.ts').inspectReleaseIdentity.handler({ db }, successorArgs);
  assert.deepEqual(identity, { receiptVersion: 2, priorBookingRevision: 4, priorEvidenceFingerprint: pending.evidenceFingerprint, basisFingerprint: pending.basisFingerprint });
  const successorPreparation = { ...successor, ok: true, operation: 'prepareRecoveryRelease', replayed: false, releaseAuthorized: false };
  const recordSuccessor = receipt => load('convex/stockRecoveryEvidence.ts').recordReleasePreparation.handler({ db }, { ...successorArgs, receipt });
  let sentSuccessor;
  const successorContext = { runQuery: async (ref, input) => {
    if (ref === 'stockRecoveryPreflight.listOpen') return preflight.listOpen.handler({ db }, {});
    if (ref === 'stockRecoveryEvidence.inspectReleaseIdentity') return load('convex/stockRecoveryEvidence.ts').inspectReleaseIdentity.handler({ db }, input);
    return inspect.handler({ db }, input);
  }, runAction: async (_ref, input) => { sentSuccessor = input.request.args; return { status: 'confirmed', result: successorPreparation }; },
  runMutation: async (_ref, input) => recordSuccessor(input.receipt) };
  assert.deepEqual(await preflight.prepareFinalRelease.handler(successorContext, { managerEpoch: 5 }), { status: 'prepared_only', releaseAuthorized: false });
  assert.equal(sentSuccessor.receiptVersion, 2); assert.equal(sentSuccessor.priorEvidenceFingerprint, pending.evidenceFingerprint);
  assert.equal(sentSuccessor.basisFingerprint, pending.basisFingerprint);
  const initialGeneration = await db.query('shared_stock_quarantine_generation').withIndex('by_key', q => q.eq('key', 'shared-stock')).first();
  delete initialGeneration.minimumManagerEpoch;
  for (const bad of [{ priorEvidenceFingerprint: 'f'.repeat(64) }, { basisFingerprint: 'f'.repeat(64) }, { priorBookingRevision: 3 }, { version: 1 }])
    await assert.rejects(recordSuccessor({ ...successorPreparation, ...bad }), /changed/);
  assert.deepEqual(await recordSuccessor(successorPreparation), { recorded: true, replayed: false, releaseAuthorized: false });
  assert.deepEqual(await recordSuccessor(successorPreparation), { recorded: true, replayed: true, releaseAuthorized: false });
  delete initialGeneration.minimumManagerEpoch;
  booking.checkoutPaidAt -= 1;
  await assert.rejects(load('convex/rmv2_sync.ts').forRmv2SyncOne.handler({ db }, { bookingId: booking._id }), /allocation changed/, 'Payment evidence must remain bound');
  booking.checkoutPaidAt += 1;
  const savedReceipt = await db.query('shared_stock_recovery_receipts').withIndex('by_booking', q => q.eq('bookingId', booking._id)).first();
  await db.delete(savedReceipt._id);
  Object.assign(booking, { rmv2Revision: 4, status: 'pending_verification' });
  delete booking.paidConfirmedAt; delete booking.idVerifyStatus; delete booking.idVerificationSource; delete booking.idVerifiedAt; delete booking.verificationChecks;
  Object.assign(reservation, { status: 'hold', end }); delete reservation.endExclusive; delete reservation.turnaroundBufferMinutes;
  delete process.env.SHARED_STOCK_RECOVERY_EXPERIMENTAL; delete process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL;
  delete booking.verificationProvider;
  const pendingWithoutProvider = await run();
  assert.equal(pendingWithoutProvider.recoveryAuthorized, false, 'Paid pending stock can be reserved without inventing a provider or approving verification');
  assert.equal(pendingWithoutProvider.basisFingerprint, first.basisFingerprint, 'Provider metadata does not change the paid physical allocation');
  assert.notEqual(pendingWithoutProvider.evidenceFingerprint, first.evidenceFingerprint, 'Recovery evidence records missing provider metadata');
  booking.verificationProvider = 'didit';
  booking.diditProviderPendingRevision=1;assert.equal((await run()).recoveryAuthorized,false,'Paid pending-verification stock recovery remains available even while Didit is reconciling');delete booking.diditProviderPendingRevision;
  booking.diditSessionId = 'didit-revised-fixture';
  assert.notEqual((await run()).evidenceFingerprint, first.evidenceFingerprint, 'a new Didit session changes the recovery evidence even if its status is unchanged');
  assert.equal((await run()).basisFingerprint, first.basisFingerprint, 'verification changes do not alter the paid allocation basis');
  delete booking.diditSessionId;
  booking.rmv2Revision = 5; await assert.rejects(run(), /changed/); booking.rmv2Revision = 4;
  risk.evidenceConflict = true; await assert.rejects(run(), /changed/); delete risk.evidenceConflict;
  risk.revision = -1; await assert.rejects(run(), /changed/); risk.revision = 3;
  booking.checkoutPaymentStatus = undefined; await assert.rejects(run(), /payment/); booking.checkoutPaymentStatus = 'paid';
  booking.checkoutExpectedAmountPence = 1; await assert.rejects(run(), /payment/); booking.checkoutExpectedAmountPence = 5000;
  booking.currency = 'EUR'; await assert.rejects(run(), /payment evidence/, 'A paid recovery must use the same GBP payment proof as a stock claim'); booking.currency = 'GBP';
  booking.currency = 'gbp'; assert.notEqual((await run()).evidenceFingerprint, first.evidenceFingerprint, 'A changed currency field invalidates recovery evidence'); booking.currency = 'GBP';
  Object.assign(booking, { stripePaymentIntentId: undefined, checkoutPaymentStatus: 'no_payment_required', checkoutPaymentAmountPence: 0, checkoutExpectedAmountPence: 0, currency: 'GBP', subtotal: 50, creditApplied: 0, checkoutCreditState: 'unspent' });
  await assert.rejects(run(), /payment evidence/, 'Zero-due recovery requires credit covering the rental');
  booking.creditApplied = 50;
  const creditProof = await run();
  booking.checkoutCreditState = 'spent';
  assert.notEqual((await run()).evidenceFingerprint, creditProof.evidenceFingerprint, 'A change to credit settlement invalidates the recovery receipt');
  booking.creditApplied = 49;
  await assert.rejects(run(), /payment evidence/, 'An underfunded zero-due rental cannot recover stock');
  Object.assign(booking, { stripePaymentIntentId: 'pi_fixture', checkoutPaymentStatus: 'paid', checkoutPaymentAmountPence: 5000, checkoutExpectedAmountPence: 5000 });
  booking.cancellationDecision = { kind: 'full_refund' }; await assert.rejects(run(), /payment or verification/); delete booking.cancellationDecision;
  const refund = put('rental_refunds', { bookingId: booking._id, status: 'pending' }); await assert.rejects(run(), /payment or verification/); await db.delete(refund._id);
  booking.status = 'returned'; await assert.rejects(run(), /payment or verification/); booking.status = 'pending_verification';
  booking.lineItems = [{ ...line, qty: 2 }]; await assert.rejects(run(), /signed allocation/); booking.lineItems = [line];
  booking.agreementName = 'Someone else'; await assert.rejects(run(), /signed allocation/); booking.agreementName = 'Renter';
  reservation.qty = 2; await assert.rejects(run(), /mapping changed/); reservation.qty = 1;
  const conflictingState = put('reservations', { bookingId: booking._id, listingId: listing._id, inventoryUnitId: unit._id, source: 'site', status: 'confirmed', start, end, qty: 1 });
  await assert.rejects(run(), /reservation states/); await db.delete(conflictingState._id);
  const extension = put('reservations', { bookingId: booking._id, listingId: listing._id, inventoryUnitId: unit._id, source: 'site', status: 'confirmed', start, end, qty: 1, extensionRequestId: 'extension' });
  await assert.rejects(run(), /Additional stock/); await db.delete(extension._id);
  const duplicate = put('inventory_units', { active: true, rmv2ItemId: 'manager-lens' });
  await assert.rejects(run(), /stock mapping/); await db.delete(duplicate._id);
  const claim = put('booking_stock_claims', { bookingId: booking._id, state: 'executing' });
  await assert.rejects(run(), /claim/);
  claim.state = 'applied'; await assert.rejects(run(), /claim/);
  await db.delete(claim._id);
  const context = {
    runQuery: async (ref, input) => ref === 'stockRecoveryPreflight.listOpen' ? preflight.listOpen.handler({ db }, input) : inspect.handler({ db }, input),
    runAction: async (_ref, input) => {
      assert.deepEqual(input.request, { operation: 'checkRecoveryFenceSet', args: { epoch: 5, fences: [{ bookingId: booking._id, revision: 3, fingerprint: 'a'.repeat(64) }] } });
      return { status: 'confirmed', result: { allocationValidated: false } };
    },
  };
  assert.deepEqual(await preflight.inspectBothSystems.handler(context, { managerEpoch: 5 }), { status: 'preflight_only', recoveryAuthorized: false, count: 1 });
  await assert.rejects(preflight.inspectBothSystems.handler({ ...context, runAction: async () => ({ status: 'unknown' }) }, { managerEpoch: 5 }), /could not be confirmed/);
  await assert.rejects(preflight.inspectBothSystems.handler({ ...context, runAction: async () => { booking.rmv2Revision = 5; return { status: 'confirmed', result: { allocationValidated: false } }; } }, { managerEpoch: 5 }), /changed/);
  booking.rmv2Revision = 4;
  await assert.rejects(preflight.inspectBothSystems.handler({ ...context, runAction: async () => { unit.name = 'changed'; booking.checkoutPaidAt -= 1; return { status: 'confirmed', result: { allocationValidated: false } }; } }, { managerEpoch: 5 }), /evidence changed/);
  const set = { generation: 2, entries: [{ bookingId: booking._id, revision: 4, warningRevision: 3, warningFingerprint: 'a'.repeat(64) }] };
  const proof = { evidenceFingerprint: 'b'.repeat(64), windows: [{ managerItemId: 'manager-lens', start, end: end + 3600000, quantity: 1, endExclusive: true, turnaroundBufferMinutes: 60 }] };
  let sent = [];
  const reserveContext = {
    runQuery: async ref => ref === 'stockRecoveryPreflight.listOpen' ? set : proof,
    runMutation: async () => ({ recorded: true, replayed: false, recoveryAuthorized: false }),
    runAction: async (ref, input) => {
      if (ref === 'stockRecoveryPreflight.inspectBothSystems') return { status: 'preflight_only', recoveryAuthorized: false, count: 1 };
      sent.push(input.request.operation);
      return { status: 'confirmed', result: { reservesStock: input.request.operation !== 'stageRecoveryFirstImport', recoveryAuthorized: false, ...(input.request.operation === 'ackRecoveryReservation' ? { siteGeneration: 2 } : {}) } };
    },
  };
  for (const action of [preflight.reserveFirstImport, preflight.prepareFinalRelease]) {
    await assert.rejects(action.handler(reserveContext, { managerEpoch: 5 }), /recovery is not enabled/i);
    assert.deepEqual(sent, [], 'A disabled recovery must not contact Manager');
  }
  process.env.SHARED_STOCK_RECOVERY_EXPERIMENTAL = 'true';
  await assert.rejects(preflight.reserveFirstImport.handler(reserveContext, { managerEpoch: 5 }), /recovery is not enabled/i);
  assert.deepEqual(sent, [], 'Both experimental switches are required');
  process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL = 'true';
  const zeroDurationProof = { ...proof, windows: [{ ...proof.windows[0], end: start + 3600000 }] };
  for (const action of [preflight.reserveFirstImport, preflight.prepareFinalRelease]) {
    await assert.rejects(action.handler({ ...reserveContext, runQuery: async ref => ref === 'stockRecoveryPreflight.listOpen' ? set : zeroDurationProof }, { managerEpoch: 5 }), /precise buffered equipment windows/);
    assert.deepEqual(sent, [], 'A zero-duration rental must never reach Manager recovery');
  }
  assert.deepEqual(await preflight.reserveFirstImport.handler(reserveContext, { managerEpoch: 5 }), { status: 'reserved_needs_reconciliation', recoveryAuthorized: false });
  assert.deepEqual(sent, ['stageRecoveryFirstImport', 'reserveRecoveryFirstImport', 'ackRecoveryReservation']);
  sent = []; let managerHeld = false; let lostResponse = true;
  const retryContext = { ...reserveContext, runAction: async (ref, input) => {
    if (ref === 'stockRecoveryPreflight.inspectBothSystems') return { status: 'preflight_only', recoveryAuthorized: false, count: 1 };
    const operation = input.request.operation; sent.push(operation);
    if (operation === 'stageRecoveryFirstImport') return { status: 'confirmed', result: { reservesStock: managerHeld, replayed: managerHeld, recoveryAuthorized: false } };
    if (operation === 'reserveRecoveryFirstImport') {
      managerHeld = true;
      if (lostResponse) { lostResponse = false; return { status: 'unknown' }; }
      return { status: 'confirmed', result: { reservesStock: true, replayed: true, recoveryAuthorized: false } };
    }
    return { status: 'confirmed', result: { reservesStock: true, replayed: false, recoveryAuthorized: false, siteGeneration: 2 } };
  } };
  await assert.rejects(preflight.reserveFirstImport.handler(retryContext, { managerEpoch: 5 }), /uncertain/);
  assert.deepEqual(await preflight.reserveFirstImport.handler(retryContext, { managerEpoch: 5 }), { status: 'reserved_needs_reconciliation', recoveryAuthorized: false });
  assert.deepEqual(sent, ['stageRecoveryFirstImport', 'reserveRecoveryFirstImport', 'stageRecoveryFirstImport', 'reserveRecoveryFirstImport', 'ackRecoveryReservation']);
  sent = []; let changedAfterReceipt = false;
  await assert.rejects(preflight.reserveFirstImport.handler({ ...reserveContext,
    runQuery: async ref => ref === 'stockRecoveryPreflight.listOpen' ? set : { ...proof, evidenceFingerprint: changedAfterReceipt ? 'c'.repeat(64) : proof.evidenceFingerprint },
    runMutation: async () => { changedAfterReceipt = true; return { recorded: true, replayed: false, recoveryAuthorized: false }; },
  }, { managerEpoch: 5 }), /changed before acknowledgement/);
  assert.deepEqual(sent, ['stageRecoveryFirstImport', 'reserveRecoveryFirstImport'], 'Stale site evidence must not be acknowledged');
  sent = []; let changedDuringAck = false;
  await assert.rejects(preflight.reserveFirstImport.handler({ ...reserveContext,
    runQuery: async ref => ref === 'stockRecoveryPreflight.listOpen' ? set : { ...proof, evidenceFingerprint: changedDuringAck ? 'c'.repeat(64) : proof.evidenceFingerprint },
    runAction: async (ref, input) => {
      if (ref === 'stockRecoveryPreflight.inspectBothSystems') return { status: 'preflight_only', recoveryAuthorized: false, count: 1 };
      sent.push(input.request.operation);
      if (input.request.operation === 'ackRecoveryReservation') changedDuringAck = true;
      return { status: 'confirmed', result: { reservesStock: input.request.operation !== 'stageRecoveryFirstImport', recoveryAuthorized: false, ...(input.request.operation === 'ackRecoveryReservation' ? { siteGeneration: 2 } : {}) } };
    },
  }, { managerEpoch: 5 }), /changed during acknowledgement/);
  sent = []; let proofReads = 0;
  await assert.rejects(preflight.reserveFirstImport.handler({ ...reserveContext, runQuery: async ref => ref === 'stockRecoveryPreflight.listOpen' ? set : { ...proof, evidenceFingerprint: ++proofReads === 1 ? 'b'.repeat(64) : 'c'.repeat(64) } }, { managerEpoch: 5 }), /changed before reservation/);
  assert.deepEqual(sent, ['stageRecoveryFirstImport']);
  await assert.rejects(preflight.reserveFirstImport.handler({ ...reserveContext, runAction: async (ref, input) => ref === 'stockRecoveryPreflight.inspectBothSystems' ? { status: 'preflight_only', recoveryAuthorized: false, count: 1 } : input.request.operation === 'stageRecoveryFirstImport' ? { status: 'confirmed', result: { reservesStock: false, recoveryAuthorized: false } } : { status: 'unknown' } }, { managerEpoch: 5 }), /uncertain/);
  const preparationContext = { ...reserveContext, runMutation: async () => ({ recorded: true, releaseAuthorized: false }), runAction: async (_ref, input) => {
    assert.equal(input.request.operation, 'prepareRecoveryRelease');
    return { status: 'confirmed', result: { releaseAuthorized: false } };
  } };
  assert.deepEqual(await preflight.prepareFinalRelease.handler(preparationContext, { managerEpoch: 5 }), { status: 'prepared_only', releaseAuthorized: false });
  let preparationReads = 0;
  await assert.rejects(preflight.prepareFinalRelease.handler({ ...preparationContext, runQuery: async ref => ref === 'stockRecoveryPreflight.listOpen' ? set : { ...proof, evidenceFingerprint: ++preparationReads === 1 ? 'b'.repeat(64) : 'c'.repeat(64) } }, { managerEpoch: 5 }), /changed during release preparation/);
  booking.checkoutPaidAt += 1;
  Object.assign(booking, { status: 'active', paidConfirmedAt: now - 500, idVerifyStatus: 'verified', idVerificationSource: 'didit', idVerifiedAt: now - 700, verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' } });
  Object.assign(reservation, { status: 'active', end: end + 86400000 + 3600000, endExclusive: true, turnaroundBufferMinutes: 60 });
  booking.status = 'confirmed';
  await assert.rejects(run(), /payment or verification/, 'a future pickup without verification valid at pickup cannot be recovered as confirmed');
  booking.status = 'active';
  const current = await run();
  const strayHold = put('reservations', { bookingId: booking._id, listingId: listing._id, inventoryUnitId: unit._id, source: 'site', status: 'hold', start, end, qty: 1 });
  await assert.rejects(run(), /reservation states/); await db.delete(strayHold._id);
  const row = current.windows[0];
  const receipt = { version: 1, ok: true, operation: 'reserveRecoveryFirstImport', bookingId: booking._id, bookingRevision: 4, warningRevision: 3, warningFingerprint: 'a'.repeat(64), evidenceFingerprint: current.evidenceFingerprint, basisFingerprint: current.basisFingerprint, managerEpoch: 5, stockFingerprint: JSON.stringify([[row.managerItemId, row.start, row.end, row.quantity]]), replayed: false, reservesStock: true, recoveryAuthorized: false };
  const receiptArgs = { ...args, receipt };
  delete process.env.SHARED_STOCK_RECOVERY_EXPERIMENTAL;
  await assert.rejects(preflightDummyRecord(receiptArgs), /recovery is not enabled/i);
  process.env.SHARED_STOCK_RECOVERY_EXPERIMENTAL = 'true';
  delete process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL;
  await assert.rejects(preflightDummyRecord(receiptArgs), /recovery is not enabled/i);
  process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL = 'true';
  await assert.rejects(preflightDummyRecord({ ...receiptArgs, receipt: { ...receipt, basisFingerprint: 'f'.repeat(64) } }), /receipt changed/);
  assert.deepEqual(await preflightDummyRecord(receiptArgs), { recorded: true, replayed: false, recoveryAuthorized: false });
  assert.deepEqual(await preflightDummyRecord(receiptArgs), { recorded: true, replayed: true, recoveryAuthorized: false });
  await assert.rejects(preflightDummyRecord({ ...receiptArgs, receipt: { ...receipt, managerEpoch: 6 } }), /stored recovery receipt changed/);
  process.env.SHARED_STOCK_RECOVERY_EXPERIMENTAL = 'true'; process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL = 'true';
  const preparedReceipt = { ...receipt, operation: 'prepareRecoveryRelease', siteGeneration: 2, releaseAuthorized: false }; delete preparedReceipt.reservesStock; delete preparedReceipt.recoveryAuthorized; delete preparedReceipt.basisFingerprint;
  const preparationArgs = { ...args, receipt: preparedReceipt };
  const recordPreparation = input => load('convex/stockRecoveryEvidence.ts').recordReleasePreparation.handler({ db }, input);
  assert.deepEqual(await recordPreparation(preparationArgs), { recorded: true, replayed: false, releaseAuthorized: false });
  assert.deepEqual(await recordPreparation(preparationArgs), { recorded: true, replayed: true, releaseAuthorized: false });
  const sourceAccount = put('accounts', { email: 'stock-fixture@example.invalid', emailVerifiedAt: now - 1000 });
  const source=put('bookings',{accountId:sourceAccount._id,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',diditSessionId:'source-session',idVerifiedAt:booking.idVerifiedAt,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
  booking.accountId=sourceAccount._id;booking.verificationReusedFrom=source._id;booking.idVerificationSource='reused_didit';
  const sourceEvidence=await run();source.diditSessionId='source-new-session';assert.notEqual((await run()).evidenceFingerprint,sourceEvidence.evidenceFingerprint,'A changed source session invalidates previously inspected recovery evidence');source.diditSessionId='source-session';
  source.diditProviderPendingRevision=1;
  for(const check of [()=>run(),()=>preflightDummyRecord(receiptArgs),()=>recordPreparation(preparationArgs)])await assert.rejects(check(),/verification source needs reconciliation/i,'Every recovery entry point rejects a pending authoritative source');
  let bridgeCalls=0;await assert.rejects(preflight.inspectBothSystems.handler({...context,runAction:async()=>{bridgeCalls++;throw Error('Unexpected Manager call')}},{managerEpoch:5}),/verification source needs reconciliation/i);assert.equal(bridgeCalls,0,'Pending verification is rejected before an external Manager preflight');
  await assert.rejects(load('convex/rmv2_sync.ts').forRmv2SyncOne.handler({db},{bookingId:booking._id}),/verification source needs reconciliation/i,'Manager import rechecks source at its shared recovery boundary');
  source.diditProviderPendingRevision=undefined;source.idVerifyStatus='rejected';await assert.rejects(run(),/verification source needs reconciliation/i,'A reconciled decline remains blocked');
  source.idVerifyStatus='verified';source.accountId='another-account';await assert.rejects(run(),/verification source needs reconciliation/i,'A transferred source is not reusable');
  await db.delete(source._id);await assert.rejects(run(),/verification source needs reconciliation/i,'A missing source remains blocked');
  delete booking.verificationReusedFrom;await assert.rejects(run(),/verification source needs reconciliation/i,'A reused approval with no source pointer is not treated as a direct approval');
  delete booking.accountId;delete booking.verificationReusedFrom;booking.idVerificationSource='didit';
  const generation = await db.query('shared_stock_quarantine_generation').withIndex('by_key', q => q.eq('key','shared-stock')).first();
  assert.equal(generation.minimumManagerEpoch, 6);
  await assert.rejects(recordPreparation({ ...preparationArgs, receipt: { ...preparedReceipt, managerEpoch: 4 } }), /changed/);
  delete process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL;
  await assert.rejects(preflightDummyRecord(receiptArgs), /recovery is not enabled/i);
  process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL = 'true';
  booking.rmv2Revision = 5; await assert.rejects(preflightDummyRecord(receiptArgs), /changed/); booking.rmv2Revision = 4;
  assert.equal(risk.state, 'open');
  process.env.SHARED_STOCK_RECOVERY_EXPERIMENTAL = 'true';
  const projection = await load('convex/rmv2_sync.ts').forRmv2SyncOne.handler({ db }, { bookingId: booking._id });
  assert.equal(projection.stockRecoveryReceipt.evidenceFingerprint, current.evidenceFingerprint);
  assert.equal(projection.stockRecoveryReceipt.siteGeneration, 2);
  booking.checkoutPaidAt -= 1;
  await assert.rejects(load('convex/rmv2_sync.ts').forRmv2SyncOne.handler({ db }, { bookingId: booking._id }), /evidence changed/);
  delete process.env.SHARED_STOCK_RECOVERY_EXPERIMENTAL;
  delete process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL;
  console.log('PASS internal stock recovery evidence: signed allocation, payment, quarantine revision, live mappings and ambiguity fail closed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
function preflightDummyRecord(input) { return load('convex/stockRecoveryEvidence.ts').recordReservationReceipt.handler({ db }, input); }
