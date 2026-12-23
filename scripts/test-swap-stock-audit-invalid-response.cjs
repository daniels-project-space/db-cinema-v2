const assert = require('node:assert/strict');
const {load, db, put, setMock} = require('./lib/rentalTestHarness.cjs');
const alerts = [], messages = [], emails = [];
process.env.ADMIN_TOKEN = 'synthetic-stock-admin';
setMock('./lib/adminPush', {...load('convex/lib/adminPush.ts'), queueOwnerNotification: async (_ctx, args) => {
  const existing = alerts.find(row => row.eventKey === args.eventKey);
  if (!existing) alerts.push(put('admin_notifications', {...args, createdAt: Date.now(), read: false}));
}});
setMock('./lib/rentalChat', {postRentalMessage: async (_ctx, args) => messages.push(args)});
setMock('./lib/rentalAllocation', {assertRentalAllocation: async () => {}});
const audit = load('convex/swapStockAudit.ts');
const notifications = load('convex/adminNotifications.ts');
const manager = load('convex/managerNotifications.ts');
const fence = load('convex/lib/swapStockFence.ts');
const account = put('accounts', {email: 'fixture@example.invalid'});
const booking = put('bookings', {accountId: account._id, status: 'confirmed', paidConfirmedAt:Date.now()-1000, lineItems:[{start:Math.floor(Date.now()/86400000)*86400000+2*86400000,pickupTime:'10:00'}], idVerifyStatus: 'verified', idVerifiedAt: Date.now(), rmv2Revision: 1, rmv2DeliveredRevision: 1, rmv2SyncStatus: 'delivered'});
const swap = put('rental_item_swaps', {bookingId: booking._id, accountId: account._id, status: 'applied', oldLine: {title: 'Camera', qty: 1}, newLine: {title: 'Lens', qty: 1}});
const unit = put('inventory_units', {rmv2ItemId: 'synthetic-manager-item'});
const reservation = put('reservations', {bookingId: booking._id, inventoryUnitId: unit._id, source: 'site', status: 'confirmed', start: 10, end: 20, qty: 1, endExclusive: true, turnaroundBufferMinutes: 60});
const receipt = put('swap_stock_applied_receipts', {swapId: swap._id, bookingId: booking._id, bookingRevision: 1, managerRequestId: 'synthetic-claim', fingerprint: 'fingerprint', executionKey: 'execution', appliedAt: 1, deliveryState: 'acknowledged', stockRisk: false, auditDueAt: Date.now() - 1, windows: [{reservationId: reservation._id, inventoryUnitId: unit._id, managerItemId: unit.rmv2ItemId, start: 10, end: 20, quantity: 1, endExclusive: true, turnaroundBufferMinutes: 60}]});
const ctx = {db, scheduler: {runAfter: async (_delay, ref, args) => emails.push({ref, args})}};

(async () => {
  for (let attempt = 1; attempt <= 3; attempt++) {
    receipt.auditDueAt = Date.now() - 1;
    const token = `attempt-${attempt}`;
    assert.ok(await audit.claim.handler(ctx, {id: receipt._id, token}));
    await audit.record.handler(ctx, {id: receipt._id, token, result: {status: 'confirmed', result: {}}});
    assert.equal(receipt.auditAttempts, attempt);
    assert.ok(receipt.auditDueAt > Date.now());
  }
  assert.equal(receipt.stockRisk, true);
  assert.equal(booking.activeItemSwapId, swap._id);
  assert.ok(alerts.some(alert => alert.eventKey.endsWith(':unavailable')));
  const unavailable = alerts.find(alert => alert.eventKey.endsWith(':unavailable'));
  assert.ok(await notifications.currentAdminNotification(ctx, unavailable));
  await db.patch(unavailable._id, {managerStatus: 'queued', managerAttempts: 0, managerDueAt: 0});
  const claim = await manager.claim.handler(ctx, {notificationId: unavailable._id});
  assert.ok(claim?.generation);
  await assert.rejects(() => fence.assertSwapStockReconciled(ctx, booking._id), /stock reconciliation/);
  assert.equal(messages.length, 0);
  receipt.auditDueAt = Date.now() - 1;
  assert.ok(await audit.claim.handler(ctx, {id: receipt._id, token: 'still-unavailable'}));
  await audit.record.handler(ctx, {id: receipt._id, token: 'still-unavailable', result: {status: 'confirmed', result: {}}});
  assert.equal(receipt.auditAttempts, 4);
  assert.ok(!alerts.some(alert => alert.eventKey.endsWith(':eligibility')), 'Malformed stock results must not be described as a successful stock check');
  receipt.auditDueAt = Date.now() - 1;
  assert.ok(await audit.claim.handler(ctx, {id: receipt._id, token: 'unproven'}));
  await audit.record.handler(ctx, {id: receipt._id, token: 'unproven', result: {status: 'confirmed', result: {stockRisk: false}}});
  assert.equal(booking.activeItemSwapId, swap._id, 'A stock check cannot clear the fence without Didit approval provenance');
  assert.equal(receipt.stockRisk, true, 'A booking eligibility block remains visible in the stock-review queue');
  const eligibility = alerts.find(alert => alert.eventKey.endsWith(':eligibility'));
  assert.ok(await notifications.currentAdminNotification(ctx, eligibility), 'A valid stock response alone does not clear an eligibility block');
  const acknowledgement = put('admin_notifications', {eventKey: `swap-acknowledgement-review:${swap._id}`,
    kind: 'checkout_failure', accountId: account._id, bookingId: booking._id, createdAt: Date.now(), read: false});
  assert.ok(await notifications.currentAdminNotification(ctx, acknowledgement), 'Manager acknowledgement alone does not clear the alert');
  assert.equal((await audit.manualCheckResult.handler(ctx,{id:receipt._id,bookingId:booking._id})).status,'review','A blocked booking is not reported as cleared');
  assert.equal((await audit.conflicts.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:booking._id})).some(row=>row.id===receipt._id),true,'The admin can still see the blocked receipt');
  assert.equal(messages.length, 0);
  assert.equal(emails.length, 0);
  Object.assign(booking, {verificationProvider: 'didit', idVerificationSource: 'didit', verificationChecks: {identity: 'approved', selfie: 'approved', address: 'approved'}});
  booking.idVerifiedAt=Date.now()-89*86400000;
  receipt.auditDueAt = Date.now() - 1;
  assert.ok(await audit.claim.handler(ctx, {id: receipt._id, token: 'pickup-expiry'}));
  await audit.record.handler(ctx, {id: receipt._id, token: 'pickup-expiry', result: {status: 'confirmed', result: {stockRisk: false}}});
  assert.equal(booking.activeItemSwapId, swap._id, 'Stock recovery cannot clear the fence if approval expires before pickup');
  assert.equal(receipt.stockRisk, true, 'An expiry-blocked booking remains reviewable until it can be cleared');
  assert.equal(messages.length, 0);
  booking.idVerifiedAt=Date.now();
  // A combined proposal may remove the first line and replace another. The
  // Manager acknowledgement can arrive while verification needs attention,
  // so its eventual audit recovery must handle every change, including null
  // newLine for a removal, instead of assuming a single replacement.
  swap.oldLine={title:'Camera',qty:1};
  swap.newLine=null;
  swap.changes=[
    {action:'remove',oldLine:swap.oldLine,newLine:null},
    {action:'replace',oldLine:{title:'Prime lens',qty:2},newLine:{title:'Zoom lens',qty:2}},
  ];
  receipt.auditDueAt = Date.now() - 1;
  assert.ok(await audit.claim.handler(ctx, {id: receipt._id, token: 'recovered'}));
  await audit.record.handler(ctx, {id: receipt._id, token: 'recovered', result: {status: 'confirmed', result: {stockRisk: false}}});
  assert.equal(receipt.stockRisk, false);
  assert.equal(receipt.auditAttempts, 0);
  assert.equal(booking.activeItemSwapId, undefined);
  assert.equal(await notifications.currentAdminNotification(ctx, unavailable), null, 'The completed audit clears the earlier availability alert');
  assert.equal(await notifications.currentAdminNotification(ctx, eligibility), null, 'Recovery clears the eligibility alert');
  assert.equal(await notifications.currentAdminNotification(ctx, acknowledgement), null, 'The exact recovered confirmation retires the acknowledgement alert');
  assert.equal(await manager.beforeDelivery.handler(ctx, {notificationId: unavailable._id, generation: claim.generation}), null,
    'Recovery after claim skips the obsolete Manager send');
  await db.patch(receipt._id, {stockRisk: true});
  assert.ok(await notifications.currentAdminNotification(ctx, unavailable), 'A newly recorded risk remains reviewable');
  await db.patch(receipt._id, {stockRisk: false});
  await fence.assertSwapStockReconciled(ctx, booking._id);
  assert.equal(messages.length, 1);
  assert.equal(emails.length, 1);
  assert.match(messages[0].text,/1 × Camera → removed/);
  assert.match(messages[0].text,/2 × Prime lens → 2 × Zoom lens/);
  assert.match(emails[0].args.detail,/1 × Camera → removed/);
  assert.match(emails[0].args.detail,/2 × Prime lens → 2 × Zoom lens/);
  receipt.auditDueAt = Date.now() - 1;
  assert.ok(await audit.claim.handler(ctx, {id: receipt._id, token: 'replay-after-recovery'}));
  await audit.record.handler(ctx, {id: receipt._id, token: 'replay-after-recovery', result: {status: 'confirmed', result: {stockRisk: false}}});
  assert.equal(messages.length, 1, 'A later successful stock audit does not repeat the recovered confirmation');
  assert.equal(emails.length, 1, 'A later successful stock audit does not repeat the recovery email');
  console.log('PASS stock audit: malformed confirmations retry, alert and fence; valid recovery clears the fence exactly once.');
})().catch(error => {console.error(error); process.exitCode = 1;});
