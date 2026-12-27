const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const requests = load('convex/rentalRequests.ts');
const renterChatActions = load('shared/renterChatAction.ts');
const itemKey = line => JSON.stringify([line.listingId, line.title, line.qty, line.start, line.end, line.lineTotal, line.dailyRate ?? null, line.pickupTime ?? null, line.returnTime ?? null]);
const operations = load('convex/rentalOperations.ts');
const bookings = load('convex/bookings.ts');
const notifications = load('convex/adminNotifications.ts');
const manager = load('convex/managerNotifications.ts');
const ownerTelegram = load('convex/ownerTelegram.ts');
const requestHistoryUi = fs.readFileSync(path.join(__dirname, '../src/components/rentals/RentalRequestHistory.tsx'), 'utf8');
assert.match(requestHistoryUi, /delivery: "Delivery request"/, 'A renter request is not presented as an existing delivery quote');
assert.match(requestHistoryUi, /request\.kind === "delivery" \? "delivery"/, 'The delivery review button avoids a duplicated request label');
assert.match(requestHistoryUi, /Approval records the request only\. Prepare a separate quote for the renter to accept; any payment or refund is handled separately\./, 'Approving an item change does not imply settlement has completed');
assert.ok(requestHistoryUi.includes('data-testid={`close-approved-request-${request._id}`}'), 'Admin UI exposes a close action for approved but unapplied renter requests');
assert.match(requestHistoryUi, /admin && selected !== request\._id && request\.status === "approved" && !request\.execution && \(request\.kind === "dates" \|\| request\.kind === "cancel" \|\| request\.kind === "handover"\) && <div className=\{styles\.actions\}>\s*<button type="button" data-testid=\{`close-approved-request-\$\{request\._id\}`\}/, 'The close control is restricted to admins and unapplied date, cancellation, or time requests and hidden while its form is open');
process.env.ADMIN_TOKEN = 'fixture-request-owner';
Date.now = () => Date.UTC(2029, 11, 1, 12);
const stockAuthorityKeys = ['RENTAL_ITEM_SWAP_ENABLED', 'RMV2_OUTBOUND_ENABLED', 'SHARED_STOCK_AUTHORITY_READY', 'SHARED_STOCK_BRIDGE_EXPERIMENTAL', 'RMV2_WEBHOOK_URL', 'SHARED_STOCK_WEBSITE_SECRET'];
const previousStockAuthorityEnv = Object.fromEntries(stockAuthorityKeys.map(key => [key, process.env[key]]));
function configureStockAuthority(enabled) {
  for (const key of stockAuthorityKeys) delete process.env[key];
  if (enabled) {
    process.env.RENTAL_ITEM_SWAP_ENABLED = 'true';
    process.env.SHARED_STOCK_AUTHORITY_READY = 'enabled';
    process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = 'true';
    process.env.RMV2_WEBHOOK_URL = 'https://fixture-manager.convex.site/dbcinema/booking-sync';
    process.env.SHARED_STOCK_WEBSITE_SECRET = 'synthetic-stock-secret-at-least-32-characters';
  }
}
function restoreStockAuthorityEnv() {
  for (const [key, value] of Object.entries(previousStockAuthorityEnv)) value === undefined ? delete process.env[key] : process.env[key] = value;
}
const jobs = [];
let previewResult = null;
const ctx = {
  db,
  scheduler: { runAfter: async (...args) => jobs.push(args) },
  runQuery: async (_query, args) => previewResult ?? ({ ok: true, start: args.start, end: args.start + 86400000, controlsSnapshot: 'fixture-snapshot', ...(args.lineIndexes ? { lineIndexes: [...args.lineIndexes].sort((a,b)=>a-b), kind: args.kind, time: args.time } : {}) }),
};
const owner = put('accounts', { email: 'request-owner@example.invalid' });
const stranger = put('accounts', { email: owner.email });
put('sessions', { token: 'owner-session', accountId: owner._id, expiresAt: Date.now() + 600000 });
put('sessions', { token: 'stranger-session', accountId: stranger._id, expiresAt: Date.now() + 600000 });
put('sessions', { token: 'expired-session', accountId: owner._id, expiresAt: Date.now() - 1 });
put('sessions', { token: 'missing-expiry', accountId: owner._id });
const bookingPass = Date.now() - 1000;
const diditApproval = { paidConfirmedAt: Date.now() - 1000, pickupTime: '12:00', verificationProvider: 'didit', idVerifyStatus: 'verified', idVerificationSource: 'didit', idVerifiedAt: bookingPass, verificationExpiresAt: bookingPass + 90 * 86400000, verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' } };
const booking = put('bookings', { accountId: owner._id, guestEmail: owner.email, status: 'confirmed', ...diditApproval, lineItems: [{ start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1 }], total: 45 });
const otherBooking = put('bookings', { accountId: stranger._id, status: 'confirmed' });
const view = { token: 'owner-session', bookingId: booking._id, paginationOpts: {numItems:30,cursor:null} };
const admin = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, paginationOpts: {numItems:30,cursor:null} };
(async () => {
  put('normalized_account_email_migrations', { key: 'accounts-v1', complete: true });
  const unpaid = put('bookings',{accountId:owner._id,guestEmail:owner.email,status:'pending_payment',lineItems:booking.lineItems,total:45});
  const unpaidArgs={token:'owner-session',bookingId:unpaid._id};
  const canCancel=async()=>renterChatActions.availableRenterRequestActions(await requests.context.handler(ctx,unpaidArgs)).some(action=>action.kind==='cancel');
  assert.equal(await canCancel(),true,'an unpaid direct draft without committed stock can show cancellation');
  const hold=put('reservations',{bookingId:unpaid._id,source:'site',status:'hold'});
  assert.equal(await canCancel(),true,'temporary website inventory remains releasable');
  await db.patch(hold._id,{status:'confirmed'});
  assert.equal(await canCancel(),false,'committed website stock removes the direct cancellation action');
  await db.patch(hold._id,{status:'hold',source:'hygglo'});
  assert.equal(await canCancel(),false,'externally sourced inventory cannot be abandoned through website checkout');
  await db.delete(hold._id);
  for (const payment of [{checkoutPaymentStatus:'no_payment_required'},{rentalPaidPence:4500},{checkoutPaidAt:Date.now()-1},{stripePaymentIntentId:'pi_existing'}]) {
    await db.patch(unpaid._id,payment);
    assert.equal(await canCancel(),false,'recorded payment evidence removes direct cancellation even while status is pending');
    await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:unpaid._id,expectedAccountId:owner._id,customerUnpaidOnly:true}),/Payment or booking status changed/);
    await db.patch(unpaid._id,Object.fromEntries(Object.keys(payment).map(key=>[key,undefined])));
  }
  const raceOwner = put('accounts', { email: 'boundary-renter@example.invalid' });
  put('sessions', { token: 'boundary-renter-session', accountId: raceOwner._id, expiresAt: Date.now() + 8 * 86400000 });
  const pickupDay = Math.floor(Date.now() / 86400000) * 86400000 + 4 * 86400000;
  const pickupInstant = load('shared/rentalWindow.ts').londonRentalInstant(pickupDay, '12:00');
  const raceBooking = put('bookings', { accountId: raceOwner._id, guestEmail: raceOwner.email, status: 'confirmed', ...diditApproval, pickupTime: '12:00', agreementDocs: [{ kind: 'cancellation', version: '2026-11-v26' }], lineItems: [{ title: 'Camera', start: pickupDay, end: pickupDay + 86400000, qty: 1 }], total: 45 });
  const raceArgs = { token: 'boundary-renter-session', bookingId: raceBooking._id, requestId: 'boundary-cancellation-0001', kind: 'cancel', detail: 'Please cancel my rental.', displayedCancellationKind: 'store_credit', displayedCancellationVersion: '2026-11-v26' };
  const realNow = Date.now;
  try {
    Date.now = () => pickupInstant - 48 * 3600000 - 1000;
    assert.equal((await requests.context.handler(ctx, raceArgs)).cancellationKind, 'store_credit');
    Date.now = () => pickupInstant - 48 * 3600000 + 1000;
    await assert.rejects(requests.submit.handler(ctx, raceArgs), /options changed or need a refresh/, 'the displayed credit-only outcome cannot silently become no refund');
    await assert.rejects(requests.submit.handler(ctx, { ...raceArgs, displayedCancellationKind: undefined, displayedCancellationVersion: undefined }), /options changed or need a refresh/, 'an older client must refresh before creating a new paid request');
    await assert.rejects(requests.submit.handler(ctx, { ...raceArgs, displayedCancellationKind: 'no_refund', displayedCancellationVersion: '2026-11-v25' }), /options changed or need a refresh/, 'a stale accepted version cannot be submitted');
    assert(!(tables.get('rental_change_requests') ?? []).some(row => row.requestId === raceArgs.requestId));
    const revised = { ...raceArgs, displayedCancellationKind: 'no_refund' };
    const firstSubmission = await requests.submit.handler(ctx, revised);
    const duplicate = await requests.submit.handler(ctx, revised);
    assert.equal(duplicate.messageId, firstSubmission.messageId, 'matching retries keep their original outcome and do not duplicate the request');
    const oldClientReplay = await requests.submit.handler(ctx, { ...revised, displayedCancellationKind: undefined, displayedCancellationVersion: undefined });
    assert.equal(oldClientReplay.messageId, firstSubmission.messageId, 'an already-saved request remains replayable by a cached older client');
    await assert.rejects(requests.submit.handler(ctx, { ...revised, displayedCancellationKind: 'store_credit' }), /different change/, 'a retry cannot alter the originally accepted outcome');
  } finally { Date.now = realNow; }
  for (const [version, expected, message] of [
    ['2026-11-v33', 'store_credit', /Account credit only/i],
    ['2026-11-v34', 'no_refund', /No rental refund and no account credit/i],
  ]) {
    const firstPickup = load('shared/rentalWindow.ts').londonRentalInstant(pickupDay, '09:00');
    const splitBooking = put('bookings', { accountId: raceOwner._id, guestEmail: raceOwner.email, status: 'confirmed', ...diditApproval, pickupTime: '16:00', agreementDocs: [{ kind: 'cancellation', version }], lineItems: [{ title: 'Camera', start: pickupDay, end: pickupDay + 86400000, qty: 1, pickupTime: '09:00' }, { title: 'Lens', start: pickupDay, end: pickupDay + 86400000, qty: 1, pickupTime: '16:00' }], total: 45 });
    const args = { token: 'boundary-renter-session', bookingId: splitBooking._id, requestId: `split-cancellation-${version}`, kind: 'cancel', detail: 'Please cancel this rental.', displayedCancellationKind: expected, displayedCancellationVersion: version };
    try {
      Date.now = () => firstPickup - 48 * 3600000;
      assert.equal((await requests.context.handler(ctx, args)).cancellationKind, expected, `${version}: renter context uses the earliest pickup and signed boundary`);
      await requests.submit.handler(ctx, args);
      const request = tables.get('rental_change_requests').find(row => row.requestId === args.requestId);
      assert.equal(request.cancellationKindAtRequest, expected);
      assert.match(tables.get('messages').find(row => row._id === request.messageId).text, message, `${version}: renter chat records the correct result`);
      const notificationsBefore = (tables.get('renter_notifications') ?? []).length;
      await requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: splitBooking._id, id: request._id, decision: 'approved', note: 'Approved under the accepted terms.' });
      assert.equal(tables.get('renter_notifications').length, notificationsBefore + 1, `${version}: approval queues exactly one renter notification`);
      assert.equal(tables.get('renter_notifications').at(-1).bookingId, splitBooking._id, `${version}: approval notification belongs to the correct rental`);
      const frozen = await bookings.prepareCancellation.handler(ctx, { bookingId: splitBooking._id, changeRequestId: request._id, expectedAccountId: raceOwner._id, expectedCancellationKind: expected });
      assert.equal(frozen.kind, expected, `${version}: authoritative settlement freezes the same result`);
    } finally { Date.now = realNow; }
  }
  const duplicateAccount = put('accounts', { email: 'duplicate-request@example.invalid', normalizedEmail: 'duplicate-request@example.invalid', emailVerifiedAt: Date.now() });
  put('accounts', { email: duplicateAccount.email, normalizedEmail: duplicateAccount.email, emailVerifiedAt: Date.now() });
  put('sessions', { token: 'duplicate-request-session', accountId: duplicateAccount._id, expiresAt: Date.now() + 600000 });
  const duplicateBooking = put('bookings', { guestEmail: duplicateAccount.email, status: 'confirmed', ...diditApproval,
    lineItems: [{ listingId: 'duplicate-request-listing', title: 'Camera', start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1 }], total: 45 });
  const duplicateRequest = put('rental_change_requests', { bookingId: duplicateBooking._id, accountId: duplicateAccount._id,
    kind: 'refund', detail: 'Please review the charge.', createdAt: Date.now(), messageId: 'old-request-message', status: 'pending' });
  const duplicateView = { token: 'duplicate-request-session', bookingId: duplicateBooking._id };
  await assert.rejects(requests.list.handler(ctx, { ...duplicateView, paginationOpts: { numItems: 30, cursor: null } }), /not available to your account/);
  await assert.rejects(requests.context.handler(ctx, duplicateView), /not available to your account/);
  await assert.rejects(requests.submit.handler(ctx, { ...duplicateView, requestId: 'duplicate-request-submit-01', kind: 'refund', detail: 'Please review the charge.' }), /not available to your account/);
  await assert.rejects(requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: duplicateBooking._id, id: duplicateRequest._id,
    decision: 'declined', note: 'The request needs a team check.' }), /not available for this rental/,
    'Historical ambiguous requests cannot cause a message or decision for the wrong customer');
  assert.equal(duplicateRequest.status, 'pending');
  duplicateRequest.status = 'approved';
  assert.equal(await requests.approvedExecutionContext.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: duplicateBooking._id, id: duplicateRequest._id }), null,
    'An already-approved ambiguous request cannot be applied');
  const uniqueAccount = put('accounts', { email: 'unique-request@example.invalid', normalizedEmail: 'unique-request@example.invalid', emailVerifiedAt: Date.now() });
  put('sessions', { token: 'unique-request-session', accountId: uniqueAccount._id, expiresAt: Date.now() + 600000 });
  const uniqueBooking = put('bookings', { guestEmail: uniqueAccount.email, status: 'confirmed', ...diditApproval,
    lineItems: [{ listingId: 'unique-request-listing', title: 'Lens', start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1 }], total: 45 });
  const uniqueRequest = put('rental_change_requests', { bookingId: uniqueBooking._id, accountId: uniqueAccount._id,
    kind: 'refund', detail: 'Please review the charge.', createdAt: Date.now(), messageId: 'unique-request-message', status: 'approved' });
  assert.ok(await requests.context.handler(ctx, { token: 'unique-request-session', bookingId: uniqueBooking._id }), 'Unique verified legacy ownership still works');
  assert.equal((await requests.approvedExecutionContext.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: uniqueBooking._id, id: uniqueRequest._id })).kind, 'refund');
  const explicitlyLinked = put('bookings', { accountId: duplicateAccount._id, guestEmail: duplicateAccount.email, status: 'confirmed', ...diditApproval,
    lineItems: [{ listingId: 'linked-request-listing', title: 'Lens', start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1 }], total: 45 });
  assert.ok(await requests.context.handler(ctx, { token: 'duplicate-request-session', bookingId: explicitlyLinked._id }), 'Explicit ownership remains authoritative even with duplicate emails');
  const extensionConflictBooking = put('bookings', { accountId: owner._id, guestEmail: owner.email, status: 'confirmed', ...diditApproval,
    lineItems: [{ listingId: 'extension-conflict-listing', title: 'Extension conflict kit', start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1, lineTotal: 45 }], total: 45 });
  put('booking_change_requests', { bookingId: extensionConflictBooking._id, accountId: owner._id, type: 'extend', status: 'pending', requestKey: 'extension-conflict-request', createdAt: Date.now() });
  assert.equal((await requests.context.handler(ctx, { token: 'owner-session', bookingId: extensionConflictBooking._id })).locked, true,
    'A pending priced extension locks the ordinary renter change controls');
  await assert.rejects(requests.submit.handler(ctx, { token: 'owner-session', bookingId: extensionConflictBooking._id, requestId: 'request-blocked-by-extension-01', kind: 'items', detail: 'Please change one item in my kit.', itemLineIndexes: [0], expectedItemKeys: [itemKey(extensionConflictBooking.lineItems[0])] }),
    /already awaiting the team/, 'a pending extension blocks a second renter change at the submit boundary');
  assert.equal((tables.get('rental_change_requests') ?? []).filter(row => row.bookingId === extensionConflictBooking._id).length, 0,
    'a blocked cross-table request writes no renter request');
  const staleReview = put('rental_change_requests', { bookingId: extensionConflictBooking._id, accountId: owner._id, kind: 'dates', detail: 'Move my rental to Friday.', createdAt: Date.now() - 120000, messageId: 'stale-review-message', status: 'pending' });
  await assert.rejects(requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: extensionConflictBooking._id, id: staleReview._id, decision: 'approved', note: 'We can move this rental to Friday.' }),
    /Resolve the other open request/, 'approval is rechecked against a still-open extension rather than a stale renter snapshot');
  assert.equal(staleReview.status, 'pending', 'a conflicting approval leaves the renter request untouched');
  const gatedCases = [
    ['unpaid-confirmed', { paidConfirmedAt: undefined }],
    ['pending-payment', { status: 'pending_payment' }],
    ['verification-incomplete', { idVerifyStatus: 'manual_review' }],
    ['verification-not-didit', { verificationProvider: 'stripe' }],
    ['missing-provenance', { idVerificationSource: undefined }],
    ['missing-approval-time', { idVerifiedAt: undefined }],
    ['incomplete-checks', { verificationChecks: { identity: 'approved', selfie: 'approved', address: 'waiting' } }],
  ];
  for (const [suffix, change] of gatedCases) {
    const blocked = put('bookings', { accountId: owner._id, guestEmail: owner.email, status: 'confirmed', ...diditApproval,
      lineItems: [{ start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1 }], total: 45, ...change });
    const args = { token: 'owner-session', bookingId: blocked._id };
    assert.equal((await requests.context.handler(ctx, args)).actionReady, false, `${suffix} hides renter request controls`);
    await assert.rejects(requests.submit.handler(ctx, { ...args, requestId: `blocked-${suffix}-0001`, kind: 'dates', detail: 'Please move my rental to Friday.' }), /payment and Didit verification/);
  }
  for (const kind of ['dates', 'handover', 'items', 'delivery']) {
    for (const status of ['pending', 'approved']) {
      const staleBooking = put('bookings', { accountId: owner._id, status: 'confirmed', ...diditApproval,
        idVerifyStatus: 'manual_review', lineItems: [{ start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1 }], total: 45 });
      const staleRequest = put('rental_change_requests', { bookingId: staleBooking._id, accountId: owner._id, kind,
        detail: 'Please change this rental.', createdAt: Date.now() - 120000, messageId: 'stale-verification-message', status,
        ...(status === 'approved' ? { decisionNote: 'We can arrange this change.' } : {}) });
      const messagesBefore = (tables.get('messages') ?? []).length;
      const decisionArgs = { token: process.env.ADMIN_TOKEN, bookingId: staleBooking._id,
        id: staleRequest._id, decision: 'approved', note: 'We can arrange this change.' };
      if (status === 'pending') {
        await assert.rejects(requests.review.handler(ctx, decisionArgs), /payment and Didit verification/,
          `${kind} cannot receive a new approval after verification changes`);
      } else {
        assert.equal((await requests.review.handler(ctx, decisionArgs)).status, 'approved',
          `${kind} returns its existing decision without creating a new approval`);
      }
      assert.equal(staleRequest.status, status);
      assert.equal((tables.get('messages') ?? []).length, messagesBefore, 'Blocked approval sends no misleading confirmation');
    }
  }
  for (const [index, field] of ['activeAdditionId', 'activeDeliveryQuoteId', 'activeExtensionId', 'activeItemSwapId', 'activePriceAdjustmentId'].entries()) {
    const operationAccount = put('accounts', { email: `active-operation-${index}@example.invalid` });
    put('sessions', { token: `active-operation-session-${index}`, accountId: operationAccount._id, expiresAt: Date.now() + 600000 });
    const operationBooking = put('bookings', { accountId: operationAccount._id, guestEmail: operationAccount.email, status: 'confirmed', ...diditApproval,
      lineItems: [{ start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1 }], total: 45, [field]: `active-${field}` });
    const operationArgs = { token: `active-operation-session-${index}`, bookingId: operationBooking._id };
    assert.equal((await requests.context.handler(ctx, operationArgs)).locked, true, `${field} locks renter change tools`);
    await assert.rejects(requests.submit.handler(ctx, { ...operationArgs, requestId: `active-lock-${index}-00001`, kind: 'dates', detail: 'Please move my rental to Friday.' }), /active rental operation/);
    const pending = put('rental_change_requests', { bookingId: operationBooking._id, accountId: operationAccount._id, kind: 'dates', detail: 'Please move my rental to Friday.', createdAt: Date.now(), messageId: `active-request-${index}`, status: 'pending' });
    const adminOperationArgs = { token: process.env.ADMIN_TOKEN, bookingId: operationBooking._id, paginationOpts: { numItems: 30, cursor: null } };
    assert.equal((await requests.list.handler(ctx, { ...adminOperationArgs, admin: true })).page[0].approvalBlocked, true, `${field} explains the blocked admin approval`);
    await assert.rejects(requests.review.handler(ctx, { ...adminOperationArgs, id: pending._id, decision: 'approved', note: 'We can arrange this change.' }), /Finish the active rental operation/);
    assert.equal(pending.status, 'pending', `${field} cannot record a stale approval`);
    await requests.review.handler(ctx, { ...adminOperationArgs, id: pending._id, decision: 'declined', note: 'Please finish the current rental operation first.' });
    assert.equal(pending.status, 'declined', `${field} still allows staff to decline the request`);
  }
  assert.equal((await requests.context.handler(ctx, { token: 'owner-session', bookingId: booking._id })).actionReady, true,
    'A paid booking with a Didit approval valid at pickup is ready');
  const refundOwner = put('accounts', { email: 'refund-review@example.invalid' });
  put('sessions', { token: 'refund-review-session', accountId: refundOwner._id, expiresAt: Date.now() + 600000 });
  const refundBooking = put('bookings', { accountId: refundOwner._id, guestEmail: refundOwner.email, status: 'confirmed', ...diditApproval,
    stripePaymentIntentId: 'pi_refund_review', lineItems: [{ listingId: 'refund-listing', title: 'Camera kit', start: Date.UTC(2030, 1, 1), end: Date.UTC(2030, 1, 2), qty: 1 }], total: 80 });
  const refundView = { token: 'refund-review-session', bookingId: refundBooking._id };
  const refundAdmin = { token: process.env.ADMIN_TOKEN, bookingId: refundBooking._id };
  const originalRefundPaidAt = refundBooking.paidConfirmedAt;
  refundBooking.paidConfirmedAt = Date.now() + 86400000;
  assert.equal((await requests.context.handler(ctx, refundView)).canRequestRefund, false, 'A future payment cannot expose refund requests');
  await assert.rejects(requests.submit.handler(ctx, { ...refundView, requestId: 'future-refund-request-0001', kind: 'refund', detail: 'Please review this rental charge.' }), /payment and Didit verification/);
  refundBooking.paidConfirmedAt = originalRefundPaidAt;
  assert.equal((await requests.context.handler(ctx, refundView)).canRequestRefund, true, 'A paid confirmed rental exposes a separate refund-review request');
  const savedRefundVerificationStatus = refundBooking.idVerifyStatus;
  refundBooking.idVerifyStatus = 'pending';
  const pendingVerificationRefundView = await requests.context.handler(ctx, refundView);
  assert.equal(pendingVerificationRefundView.actionReady, false, 'Other rental changes remain gated while verification is pending');
  assert.equal(pendingVerificationRefundView.canRequestRefund, true, 'A paid renter may still ask the team to review a refund');
  const refundArgs = { ...refundView, requestId: 'refund-review-request-0001', kind: 'refund', detail: 'The delivered kit arrived with a damaged case.' };
  const refundThread=put('chat_threads',{accountId:refundOwner._id,bookingId:refundBooking._id,escalated:false,gafferGeneration:7,updatedAt:Date.now()-1000});
  const priorTelegram = [process.env.TELEGRAM_BOT_TOKEN,process.env.TELEGRAM_ADMIN_CHAT_ID];process.env.TELEGRAM_BOT_TOKEN='fixture';process.env.TELEGRAM_ADMIN_CHAT_ID='fixture';const firstJobs=jobs.length;
  const refundSubmit=await requests.submit.handler(ctx, refundArgs);
  refundBooking.idVerifyStatus = savedRefundVerificationStatus;
  assert.equal(refundThread.gafferGeneration,8,'A rental request starts a new handoff generation');
  const staleReceipt=await load('convex/chat.ts')._setEscalated.handler(ctx,{accountId:refundOwner._id,bookingId:refundBooking._id,escalated:true,expectedGeneration:7,tgMessageId:1234});
  assert.equal(staleReceipt,false,'A late Telegram receipt from an earlier handoff cannot bind to this request');
  assert.equal(refundThread.tgMessageId,undefined);
  assert(jobs.slice(firstJobs).some(([,ref,args])=>ref==='chat.autoResumeGaffer'&&args.expectedGeneration===8),'Auto-resume belongs to the new request handoff');
  const refundAlert=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${refundSubmit.messageId}`);assert.equal(refundAlert?.telegramStatus,'queued');assert.equal(jobs.slice(firstJobs).filter(([,ref,args])=>ref==='ownerTelegram.deliver'&&args.notificationId===refundAlert._id).length,1);assert.equal(jobs.slice(firstJobs).filter(([,ref])=>ref==='notify.renterChat').length,0,'A change request uses one durable Telegram path');
  assert.equal(refundAlert.title,'Rental request · Refund review','A refund review is distinguishable from an ordinary message without implying a refund was paid');
  for(const [index,key] of ['TELEGRAM_BOT_TOKEN','TELEGRAM_ADMIN_CHAT_ID'].entries())priorTelegram[index]===undefined?delete process.env[key]:process.env[key]=priorTelegram[index];
  const refundRequest = tables.get('rental_change_requests').find(row => row.requestId === refundArgs.requestId);
  const ownerBeforeTransfer = refundBooking.accountId;
  refundBooking.accountId = put('accounts', { email: 'transfer@example.invalid' })._id;
  const transferredList = await requests.list.handler(ctx, { ...refundAdmin, admin: true, paginationOpts: { numItems: 20, cursor: null } });
  assert.equal(transferredList.page.find(row => row._id === refundRequest._id).requestUnavailable, true, 'A request from a previous rental owner cannot be reviewed');
  await assert.rejects(requests.review.handler(ctx, { ...refundAdmin, id: refundRequest._id, decision: 'declined', note: 'Request cannot be handled here.' }), /not available/);
  refundBooking.accountId = ownerBeforeTransfer;
  assert.equal(refundRequest.status, 'pending', 'A renter refund request waits for a staff decision');
  refundBooking.paidConfirmedAt = Date.now() + 86400000;
  const staleRefundList = await requests.list.handler(ctx, { ...refundAdmin, admin: true, paginationOpts: { numItems: 20, cursor: null } });
  assert.equal(staleRefundList.page.find(row => row._id === refundRequest._id).refundReviewUnavailable, true, 'Admin projection disables review when payment evidence becomes stale');
  await assert.rejects(requests.review.handler(ctx, { ...refundAdmin, id: refundRequest._id, decision: 'approved', note: 'Approved for follow-up; confirm the supported amount separately.' }), /paid, confirmed rental/);
  assert.equal(refundRequest.status, 'pending', 'A future payment cannot approve a stale refund request');
  refundBooking.paidConfirmedAt = originalRefundPaidAt;
  assert.match(tables.get('messages').at(-1).text, /Refund review request/);
  assert.equal(tables.get('rental_refunds')?.length ?? 0, 0, 'A request never creates a Stripe refund job');
  assert.equal((await requests.context.handler(ctx, refundView)).locked, true, 'A pending refund review blocks stacked renter changes');
  const refundMessageCount = tables.get('messages').length;
  await requests.submit.handler(ctx, refundArgs);
  assert.equal(refundThread.gafferGeneration,8,'Retrying the request does not restart the handoff');
  assert.equal(tables.get('messages').length, refundMessageCount, 'An exact retry is idempotent and does not duplicate the refund request');
  await assert.rejects(requests.submit.handler(ctx, { ...refundArgs, detail: 'Request a different refund amount instead.' }), /different change/);
  await requests.review.handler(ctx, { ...refundAdmin, id: refundRequest._id, decision: 'approved', note: 'Approved for follow-up; confirm the supported amount separately.' });
  assert.equal(refundBooking.total, 80, 'Approving review does not alter the rental charge');
  assert.equal(tables.get('rental_refunds')?.length ?? 0, 0, 'Approving review does not move money');
  assert.match(tables.get('messages').at(-1).text, /not a refund confirmation/);
  assert.equal((await requests.context.handler(ctx, refundView)).locked, false, 'A reviewed refund request does not permanently lock renter controls');
  const returnedOwner = put('accounts', { email: 'returned-refund@example.invalid' });
  put('sessions', { token: 'returned-refund-session', accountId: returnedOwner._id, expiresAt: Date.now() + 600000 });
  const completedAt = Date.now() - 1000;
  const returnedRefund = put('bookings', { ...refundBooking, _id: 'returned-refund-fixture', accountId: returnedOwner._id, guestEmail: returnedOwner.email, status: 'returned', returnedAt: completedAt, actualReturnedAt: completedAt, depositAmount: 0, lateFeeAmount: 0, lateFeeStatus: 'none', returnStatement: { issuedAt: completedAt, actualReturnedAt: completedAt, securityPaid: 0, securityRefunded: 0, damageTotal: 0, damageFromHold: 0, lateAssessed: 0, rentalRefunded: 0 }, returnDecision: { actualReturnedAt: completedAt, damageKept: 0, chargeLate: false } });
  const returnedView = { token: 'returned-refund-session', bookingId: returnedRefund._id };
  assert.equal((await requests.context.handler(ctx, returnedView)).canRequestRefund, true, 'A clean completed paid return can request manual refund review');
  for (const [field, value] of [['damageTotal', 1], ['damageFromHold', 1], ['damageAssessed', 1], ['securityPaid', 1], ['securityRefunded', 1], ['holdAmount', 1], ['lateAssessed', 1], ['rentalRefunded', 1], ['actualReturnedAt', completedAt - 1]]) {
    returnedRefund.returnStatement[field] = value;
    assert.equal((await requests.context.handler(ctx, returnedView)).canRequestRefund, false, `Conflicting statement ${field} cannot prove a clean return`);
    if (field === 'damageAssessed' || field === 'holdAmount') delete returnedRefund.returnStatement[field]; else returnedRefund.returnStatement[field] = field === 'actualReturnedAt' ? completedAt : 0;
  }
  delete returnedRefund.lateFeeStatus;
  assert.equal((await requests.context.handler(ctx, returnedView)).canRequestRefund, false, 'Missing late-settlement status is not proof of a clean return');
  returnedRefund.lateFeeStatus = 'none';
  returnedRefund.securityPolicyVersion = '2026-10-refundable-deposit-v1';
  returnedRefund.depositAmount = 50; returnedRefund.depositKept = 0; returnedRefund.depositRefundAmount = 50; returnedRefund.depositRefunded = true;
  returnedRefund.depositReturnReceipts = [{ paymentIntentId: 'pi_deposit', stripeRefundId: 're_deposit', amountPence: 5000, status: 'pending' }];
  Object.assign(returnedRefund.returnStatement, { securityPaid: 50, securityRefunded: 50, securityRefundedConfirmed: 50, depositRefundState: 'succeeded' });
  assert.equal((await requests.context.handler(ctx, returnedView)).canRequestRefund, false, 'Pending deposit refund is never treated as settled');
  returnedRefund.depositReturnReceipts[0].status = 'succeeded';
  assert.equal((await requests.context.handler(ctx, returnedView)).canRequestRefund, true, 'A fully refunded cash deposit with matching statement supports manual review');
  returnedRefund.returnDecision.depositKept = 1;
  assert.equal((await requests.context.handler(ctx, returnedView)).canRequestRefund, false, 'A conflicting return decision is not settled proof');
  delete returnedRefund.returnDecision.depositKept;
  returnedRefund.returnStatement.securityRefundedConfirmed = 0;
  assert.equal((await requests.context.handler(ctx, returnedView)).canRequestRefund, false, 'A conflicting deposit statement is not settled proof');
  returnedRefund.depositAmount = 0; delete returnedRefund.securityPolicyVersion; delete returnedRefund.depositKept; delete returnedRefund.depositRefundAmount; delete returnedRefund.depositRefunded; delete returnedRefund.depositReturnReceipts;
  Object.assign(returnedRefund.returnStatement, { securityPaid: 0, securityRefunded: 0 }); delete returnedRefund.returnStatement.securityRefundedConfirmed; delete returnedRefund.returnStatement.depositRefundState;
  const pendingReturnRefund = put('rental_refunds', { bookingId: returnedRefund._id, status: 'pending' });
  assert.equal((await requests.context.handler(ctx, returnedView)).canRequestRefund, false, 'Pending financial settlement cannot use the returned exception');
  await db.delete(pendingReturnRefund._id);
  const returnedArgs = { ...returnedView, requestId: 'returned-refund-request-0001', kind: 'refund', detail: 'Please review the rental charge.' };
  const returnedSubmission = await requests.submit.handler(ctx, returnedArgs);
  const returnedRequest = tables.get('rental_change_requests').find(row => row.requestId === returnedArgs.requestId);
  const returnedAdminList = await requests.list.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: returnedRefund._id, admin: true, paginationOpts: { numItems: 20, cursor: null } });
  assert.equal(returnedAdminList.page.find(row => row._id === returnedRequest._id).approvalBlocked, false, 'Admin review projection uses the same clean-return fence');
  assert.equal(returnedAdminList.page.find(row => row._id === returnedRequest._id).refundReviewUnavailable, false, 'A paid clean return is available for review');
  assert.equal((await requests.submit.handler(ctx, returnedArgs)).messageId, returnedSubmission.messageId, 'Returned refund request retries remain idempotent');
  const conflict = put('rental_security_charges', { bookingId: returnedRefund._id, state: 'processing' });
  const conflictedList = await requests.list.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: returnedRefund._id, admin: true, paginationOpts: { numItems: 20, cursor: null } });
  assert.equal(conflictedList.page.find(row => row._id === returnedRequest._id).refundReviewUnavailable, true, 'A new security charge immediately invalidates returned refund review');
  await assert.rejects(requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: returnedRefund._id, id: returnedRequest._id, decision: 'approved', note: 'Approved for follow-up only.' }), /refund review request/i, 'A newly created security charge fences approval');
  await db.delete(conflict._id);
  await requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: returnedRefund._id, id: returnedRequest._id, decision: 'approved', note: 'Approved for follow-up only.' });
  assert.equal(tables.get('rental_refunds')?.length ?? 0, 0, 'Returned refund review never creates a financial operation');
  await assert.rejects(requests.submit.handler(ctx, { ...returnedView, requestId: 'returned-other-request-00001', kind: 'dates', detail: 'Please move the rental dates.' }), /rental has finished/i);
  const actionCtx = { ...ctx,
    runMutation: async (_ref, args) => requests.review.handler(ctx, args),
    runQuery: async (_ref, args) => {
      assert.deepEqual(Object.keys(args).sort(), ['bookingId', 'id', 'token'], 'The internal query receives only its declared arguments');
      return requests.approvedExecutionContext.handler(ctx, args);
    },
  };
  const applyResult = await requests.approveAndApply.handler(actionCtx, { ...refundAdmin, id: refundRequest._id, note: 'Approved for follow-up; confirm the supported amount separately.' });
  assert.equal(applyResult.status, 'needs_review', 'Even a direct approve-and-apply call routes a refund request to separate manual settlement');
  assert.equal(tables.get('rental_refunds')?.length ?? 0, 0, 'The combined action cannot issue a renter-requested refund');
  for (const kind of ['items', 'delivery']) {
    const quoteBooking = put('bookings', { accountId: refundOwner._id, status: 'confirmed', fulfilment: 'pickup', ...diditApproval,
      lineItems: [{ listingId: `quote-${kind}`, title: 'Camera', start: Date.UTC(2030, 1, 1), end: Date.UTC(2030, 1, 2), qty: 1, lineTotal: 80 }], total: 80 });
    const line = quoteBooking.lineItems[0];
    const quoteRequest = put('rental_change_requests', { bookingId: quoteBooking._id, accountId: refundOwner._id, kind, status: 'pending', detail: 'Please arrange this change.',
      ...(kind === 'delivery' ? { requestedDeliveryLegs: 'one_way' } : { requestedItems: { lineIndexes: [0], selections: [{ originalIndex: 0, ...line }] } }) });
    const result = await requests.approveAndApply.handler(actionCtx, { token: process.env.ADMIN_TOKEN, bookingId: quoteBooking._id, id: quoteRequest._id, note: 'Approved for a separate quote.' });
    assert.equal(result.status, 'needs_review', `${kind} approval must report that the quote is still needed`);
    assert.match(result.detail, /quote/i);
    assert.equal(quoteRequest.status, 'approved');
    assert.equal(quoteRequest.execution, undefined, 'The booking is not changed by approval alone');
    assert.equal(quoteBooking.total, 80);
  }
  const declinedArgs = { ...refundView, requestId: 'refund-review-request-0002', kind: 'refund', detail: 'The renter reports an incorrect accessory charge.' };
  const declineSubmission = await requests.submit.handler(ctx, declinedArgs);
  const declineAlert = tables.get('admin_notifications').find(row => row.eventKey === `renter-message:${declineSubmission.messageId}`);
  assert.ok(await notifications.currentAdminNotification(ctx, declineAlert));
  const declinedRefund = tables.get('rental_change_requests').find(row => row.requestId === declinedArgs.requestId);
  await requests.review.handler(ctx, { ...refundAdmin, id: declinedRefund._id, decision: 'declined', note: 'The charge matches the accepted rental invoice.' });
  assert.equal(declinedRefund.status, 'declined', 'A staff decline is visible in the renter request history');
  assert.equal(await notifications.currentAdminNotification(ctx, declineAlert), null, 'Decline also retires the review alert');
  assert.match(tables.get('messages').at(-1).text, /No refund was issued/);
  const noStripeBooking = put('bookings', { accountId: refundOwner._id, guestEmail: refundOwner.email, status: 'confirmed', ...diditApproval,
    lineItems: [{ listingId: 'credit-only-listing', title: 'Camera kit', start: Date.UTC(2030, 1, 1), end: Date.UTC(2030, 1, 2), qty: 1 }], total: 80 });
  assert.equal((await requests.context.handler(ctx, { ...refundView, bookingId: noStripeBooking._id })).canRequestRefund, false, 'The separate cash-refund request is hidden without a Stripe payment source');
  await assert.rejects(requests.submit.handler(ctx, { ...refundView, bookingId: noStripeBooking._id, requestId: 'refund-no-stripe-000001', kind: 'refund', detail: 'Please review the rental charge.' }), /paid, confirmed rental/);
  put('booking_change_requests',{bookingId:noStripeBooking._id,accountId:refundOwner._id,type:'extend',status:'applied',paymentIntentId:'pi_later_refund_review',priceDelta:30,cardPaidPence:3000});
  const laterPaymentView={...refundView,bookingId:noStripeBooking._id};
  assert.equal((await requests.context.handler(ctx,laterPaymentView)).canRequestRefund,true,'A later paid extension exposes a refund review despite setup-only original checkout');
  const laterArgs={...laterPaymentView,requestId:'refund-later-payment-0001',kind:'refund',detail:'Please review my extension payment.'};
  await requests.submit.handler(ctx,laterArgs);
  const laterRequest=tables.get('rental_change_requests').find(row=>row.requestId===laterArgs.requestId);
  await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:noStripeBooking._id,id:laterRequest._id,decision:'approved',note:'We will review this payment separately.'});
  assert.equal(laterRequest.status,'approved');
  assert.equal(tables.get('rental_refunds')?.length??0,0,'Request and review never perform payment settlement');
  const deliveryOwner = put('accounts', { email: 'delivery-request@example.invalid' });
  put('sessions', { token: 'delivery-request-session', accountId: deliveryOwner._id, expiresAt: Date.now() + 600000 });
  const deliveryBooking = put('bookings', { accountId: deliveryOwner._id, guestEmail: deliveryOwner.email, status: 'confirmed', fulfilment: 'pickup', address: '10 Private Road, London, SW1A 1AA', ...diditApproval,
    lineItems: [{ listingId: 'delivery-request-listing', title: 'Camera kit', start: Date.UTC(2030, 1, 1), end: Date.UTC(2030, 1, 2), qty: 1 }], total: 80 });
  const deliveryView = { token: 'delivery-request-session', bookingId: deliveryBooking._id };
  const deliveryAdmin = { token: process.env.ADMIN_TOKEN, bookingId: deliveryBooking._id };
  const collectionOwner = put('accounts', { email: 'collection-request@example.invalid' });
  put('sessions', { token: 'collection-request-session', accountId: collectionOwner._id, expiresAt: Date.now() + 600000 });
  const collectionBooking = put('bookings', { accountId: collectionOwner._id, guestEmail: collectionOwner.email, status: 'confirmed', fulfilment: 'delivery', deliveryLegs: 'one_way', returnTime: '18:00', address: '10 Private Road, London, SW1A 1AA', ...diditApproval,
    lineItems: [{ listingId: 'collection-request-listing', title: 'Camera kit', start: Date.UTC(2030, 1, 1), end: Date.UTC(2030, 1, 2), qty: 1 }], total: 80 });
  const collectionArgs = { token: 'collection-request-session', bookingId: collectionBooking._id, requestId: 'collection-request-0001', kind: 'delivery', detail: 'Please collect the equipment.', deliveryLegs: 'collection_only' };
  const oldCollectionFlag = process.env.RENTAL_COLLECTION_REQUEST_ENABLED;
  delete process.env.RENTAL_COLLECTION_REQUEST_ENABLED;
  assert.equal((await requests.context.handler(ctx, collectionArgs)).canRequestCollection, false, 'The incomplete collection upgrade is not offered by default');
  await assert.rejects(requests.submit.handler(ctx, collectionArgs), /Delivery quotes are available/, 'Calling the mutation directly cannot bypass the disabled feature');
  process.env.RENTAL_COLLECTION_REQUEST_ENABLED = 'true';
  assert.equal((await requests.context.handler(ctx, collectionArgs)).canRequestCollection, true);
  await assert.rejects(requests.submit.handler(ctx, { ...collectionArgs, token: 'stranger-session', requestId: 'collection-foreign-0001' }), /not available|not found|access/i, 'A different account cannot request changes to this rental');
  const collectionFinancialState = () => JSON.stringify({ status: collectionBooking.status, fulfilment: collectionBooking.fulfilment, deliveryLegs: collectionBooking.deliveryLegs, address: collectionBooking.address, total: collectionBooking.total, deliveryQuoteId: collectionBooking.deliveryQuoteId });
  const collectionBefore = collectionFinancialState();
  const collectionResult = await requests.submit.handler(ctx, collectionArgs);
  const collectionRequest = tables.get('rental_change_requests').find(row => row.requestId === collectionArgs.requestId);
  assert.equal(collectionRequest.requestedDeliveryLegs, 'collection_only');
  assert.equal(collectionRequest.status, 'pending');
  assert.equal((await requests.submit.handler(ctx, collectionArgs)).messageId, collectionResult.messageId, 'A replay does not create another request');
  assert.equal(collectionFinancialState(), collectionBefore, 'Requesting collection cannot change fulfilment or funds');
  await requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: collectionBooking._id, id: collectionRequest._id, decision: 'approved', note: 'We will follow up in chat.' });
  assert.match(tables.get('messages').at(-1).text, /Collection is not booked/i);
  assert.equal(collectionFinancialState(), collectionBefore, 'Manual review is not a booking or payment');
  const quoteEnabledBooking = put('bookings', { ...collectionBooking, _id: undefined });
  const quoteEnabledRequest = put('rental_change_requests', { bookingId: quoteEnabledBooking._id, accountId: collectionOwner._id, kind: 'delivery', requestedDeliveryLegs: 'collection_only', status: 'pending', detail: 'Please collect.', messageId: 'collection-quote-enabled-message' });
  const oldCollectionQuoteFlag = process.env.RENTAL_COLLECTION_QUOTE_ENABLED;
  process.env.RENTAL_COLLECTION_QUOTE_ENABLED = 'true';
  await requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: quoteEnabledBooking._id, id: quoteEnabledRequest._id, decision: 'approved', note: 'We will send a quote.' });
  assert.match(tables.get('messages').at(-1).text, /approved your return collection request for a price quote/i);
  assert.match(tables.get('messages').at(-1).text, /until you accept.*payment is confirmed/i);
  assert.equal(quoteEnabledBooking.deliveryLegs, 'one_way', 'Approving a collection quote does not change fulfilment');
  oldCollectionQuoteFlag === undefined ? delete process.env.RENTAL_COLLECTION_QUOTE_ENABLED : process.env.RENTAL_COLLECTION_QUOTE_ENABLED = oldCollectionQuoteFlag;
  const activeCollectionBooking = put('bookings', { ...collectionBooking, _id: undefined, status: 'active', returnTime: '18:00' });
  const activeArgs = { ...collectionArgs, bookingId: activeCollectionBooking._id, requestId: 'active-collection-0001' };
  assert.equal((await requests.context.handler(ctx, activeArgs)).canRequestCollection, true, 'An active rental may request courier collection before its return');
  await requests.submit.handler(ctx, activeArgs);
  const activeRequest = tables.get('rental_change_requests').find(row => row.requestId === activeArgs.requestId);
  await requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: activeCollectionBooking._id, id: activeRequest._id, decision: 'approved', note: 'We will prepare a quote.' });
  assert.equal(activeRequest.status, 'approved');
  activeCollectionBooking.lineItems = activeCollectionBooking.lineItems.map(line => ({ ...line, end: Date.UTC(2020, 1, 2) }));
  assert.equal((await requests.context.handler(ctx, activeArgs)).canRequestCollection, false, 'Collection cannot be requested after the return deadline');
  await assert.rejects(requests.submit.handler(ctx, { ...activeArgs, requestId: 'active-collection-late' }), /Delivery quotes are available/);
  const staleCollection = put('rental_change_requests', { bookingId: collectionBooking._id, accountId: collectionOwner._id, kind: 'delivery', requestedDeliveryLegs: 'collection_only', status: 'pending', detail: 'Please collect.', messageId: 'stale-collection-message' });
  collectionBooking.deliveryLegs = 'round_trip';
  await assert.rejects(requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: collectionBooking._id, id: staleCollection._id, decision: 'approved', note: 'We will follow up.' }), /Delivery can only be quoted/, 'A changed delivery leg cannot be approved as a one-way collection upgrade');
  assert.equal(staleCollection.status, 'pending');
  collectionBooking.deliveryLegs = 'one_way';
  oldCollectionFlag === undefined ? delete process.env.RENTAL_COLLECTION_REQUEST_ENABLED : process.env.RENTAL_COLLECTION_REQUEST_ENABLED = oldCollectionFlag;
  assert.equal((await requests.context.handler(ctx, deliveryView)).canRequestDelivery, true, 'Only a paid and fully verified confirmed pickup rental exposes delivery requests');
  await assert.rejects(requests.submit.handler(ctx, { ...deliveryView, requestId: 'delivery-request-missing-leg-01', kind: 'delivery', detail: 'Please quote delivery.' }), /one-way or return delivery/,
    'The request boundary requires an explicit one-way or round-trip choice');
  const deliveryRequestArgs = { ...deliveryView, requestId: 'delivery-request-one-way-0001', kind: 'delivery', detail: 'Please provide a delivery quote.', deliveryLegs: 'one_way' };
  const deliveryBefore = JSON.stringify({ status: deliveryBooking.status, fulfilment: deliveryBooking.fulfilment, total: deliveryBooking.total, address: deliveryBooking.address });
  const deliverySubmission=await requests.submit.handler(ctx, deliveryRequestArgs);
  const deliveryMessage=tables.get('messages').find(row=>row._id===deliverySubmission.messageId);
  assert.match(deliveryMessage.text, /one-way delivery with return in person at Trafalgar Square/i, 'A one-way request clearly states the renter returns the kit');
  assert.match(deliveryMessage.text,/share (?:your |the )?delivery address and postcode/i,'The chat request asks for the address required to quote');
  assert.doesNotMatch(deliveryMessage.text,/saved address/i,'The request must not imply that a usable delivery address was saved');
  const deliveryThread=tables.get('chat_threads').find(row=>row.bookingId===deliveryBooking._id&&row.accountId===deliveryOwner._id);
  assert.equal(deliveryThread.gafferGeneration,1,'A rental request that creates a chat starts its first handoff generation');
  const deliveryAlert=tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${deliverySubmission.messageId}`);
  assert.equal(deliveryAlert.title,'Rental request · Delivery quote','A one-way or return delivery request is distinguishable from an ordinary message');
  assert.equal((await requests.submit.handler(ctx,deliveryRequestArgs)).messageId,deliverySubmission.messageId,'A retry preserves the original request');
  assert.equal(tables.get('admin_notifications').filter(row=>row.eventKey===`renter-message:${deliverySubmission.messageId}`).length,1,'A request replay cannot duplicate its owner notification');
  const deliveryRequest = tables.get('rental_change_requests').find(row => row.requestId === deliveryRequestArgs.requestId);
  assert.equal(deliveryRequest.status, 'pending', 'A renter delivery request is saved for explicit staff review');
  assert.equal(deliveryRequest.requestedDeliveryLegs, 'one_way');
  assert.equal((await requests.context.handler(ctx, deliveryView)).locked, true, 'An unresolved delivery request blocks conflicting renter changes');
  assert.equal((await requests.list.handler(ctx, { ...deliveryAdmin, admin: true, paginationOpts: { numItems: 30, cursor: null } })).page.find(row => row._id === deliveryRequest._id).requestedDeliveryLegs, 'one_way', 'The admin review card receives the requested delivery type');
  assert.doesNotMatch(tables.get('messages').at(-1).text, /Private Road|SW1A 1AA/, 'Exact renter address is not copied into chat');
  await assert.rejects(requests.submit.handler(ctx, { ...deliveryView, requestId: 'delivery-request-conflict-0001', kind: 'dates', detail: 'Move this rental to Friday.', proposedStart: Date.UTC(2030, 1, 2), displayedDatePreview: { end: Date.UTC(2030, 1, 3), snapshot: 'fixture-snapshot' } }), /already awaiting the team/);
  await requests.review.handler(ctx, { ...deliveryAdmin, id: deliveryRequest._id, decision: 'approved', note: 'We will prepare the requested one-way delivery quote.' });
  assert.equal(deliveryRequest.status, 'approved', 'Only a staff decision approves the delivery request');
  assert.match(tables.get('messages').at(-1).text, /approved your one-way delivery \(return in person at Trafalgar Square\) request for a price quote/i);
  assert.match(tables.get('messages').at(-1).text, /until you accept the quoted terms and payment is confirmed/i);
  assert.equal(JSON.stringify({ status: deliveryBooking.status, fulfilment: deliveryBooking.fulfilment, total: deliveryBooking.total, address: deliveryBooking.address }), deliveryBefore, 'Request approval does not change fulfilment, address, price, or payment');
  assert.equal((tables.get('rental_delivery_quotes') ?? []).length, 0, 'Request approval does not create a quote or payment link');
  assert.equal((await requests.context.handler(ctx, deliveryView)).locked, false, 'An approved request unlocks the separate admin quote step');
  const providedAddressBooking = put('bookings', { accountId: deliveryOwner._id, status: 'confirmed', fulfilment: 'pickup', ...diditApproval,
    lineItems: [{ listingId: 'addressed-delivery-listing', title: 'Camera', start: Date.UTC(2030, 1, 1), end: Date.UTC(2030, 1, 2), qty: 1 }], total: 80 });
  for (const [suffix, detail] of [['invalid', 'Delivery address: Studio 2\nPostcode: NOTVALID'], ['mismatch', 'Delivery address: 1 Road, SW1A 1AA\nPostcode: EC1A 1BB'], ['ambiguous', 'Delivery address: 1 Road, SW1A 1AA or EC1A 1BB\nPostcode: SW1A 1AA']]) {
    await assert.rejects(requests.submit.handler(ctx, { token: deliveryView.token, bookingId: providedAddressBooking._id, requestId: `delivery-request-${suffix}-0001`, kind: 'delivery', detail, deliveryLegs: 'round_trip' }), /valid delivery address and matching UK postcode/, 'Structured requests cannot present an invalid delivery location as complete');
  }
  const addressedRequest = await requests.submit.handler(ctx, { token: deliveryView.token, bookingId: providedAddressBooking._id, requestId: 'delivery-request-address-0001', kind: 'delivery', detail: 'Delivery address: Studio 2\n123 Film Street\nPostcode: SW1A 1AA', deliveryLegs: 'round_trip' });
  const addressedMessage = tables.get('messages').find(row => row._id === addressedRequest.messageId);
  assert.match(addressedMessage.text, /Studio 2\n123 Film Street\nPostcode: SW1A 1AA/, 'Explicitly provided delivery details reach the rental conversation');
  assert.doesNotMatch(addressedMessage.text, /Please share your delivery address/, 'The renter is not asked to repeat the address they just supplied');
  assert.equal(providedAddressBooking.fulfilment, 'pickup', 'A delivery request cannot change fulfilment');
  for (const [legs, expected] of [['round_trip', /delivery and courier collection request for a price quote/i], [undefined, /approved your delivery request for a price quote/i]]) {
    const historicalBooking = put('bookings', { accountId: deliveryOwner._id, status: 'confirmed', fulfilment: 'pickup', ...diditApproval,
      lineItems: [{ listingId: 'historical-delivery-listing', title: 'Camera', start: Date.UTC(2030, 1, 1), end: Date.UTC(2030, 1, 2), qty: 1 }], total: 80 });
    const historicalRequest = put('rental_change_requests', { bookingId: historicalBooking._id, accountId: deliveryOwner._id, kind: 'delivery', status: 'pending', detail: 'Please quote delivery.', ...(legs ? { requestedDeliveryLegs: legs } : {}) });
    if (!legs) {
      await assert.rejects(requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: historicalBooking._id, id: historicalRequest._id, decision: 'approved', note: 'We will prepare a quote.' }), /Delivery can only be quoted/, 'A legacy request without delivery legs must be clarified before approval');
      continue;
    }
    await requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: historicalBooking._id, id: historicalRequest._id, decision: 'approved', note: 'We will prepare a quote.' });
    const response = tables.get('messages').at(-1).text;
    assert.match(response, expected, 'The approval only describes the service actually requested');
  }
  const declinedDeliveryBooking = put('bookings', { accountId: deliveryOwner._id, guestEmail: deliveryOwner.email, status: 'confirmed', fulfilment: 'pickup', ...diditApproval,
    lineItems: [{ listingId: 'delivery-decline-listing', title: 'Audio kit', start: Date.UTC(2030, 1, 1), end: Date.UTC(2030, 1, 2), qty: 1 }], total: 80 });
  const declinedDeliveryArgs = { ...deliveryView, bookingId: declinedDeliveryBooking._id, requestId: 'delivery-request-decline-0001', kind: 'delivery', detail: 'Please quote courier collection.', deliveryLegs: 'round_trip' };
  await requests.submit.handler(ctx, declinedDeliveryArgs);
  const declinedDeliveryRequest = tables.get('rental_change_requests').find(row => row.requestId === declinedDeliveryArgs.requestId);
  await requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: declinedDeliveryBooking._id, id: declinedDeliveryRequest._id, decision: 'declined', note: 'We cannot arrange courier collection for these dates.' });
  assert.equal(declinedDeliveryRequest.status, 'declined', 'Staff can decline a delivery request without changing the rental');
  assert.equal(declinedDeliveryBooking.fulfilment, 'pickup');
  assert.equal((tables.get('rental_delivery_quotes') ?? []).length, 0, 'Declining a request creates no quote or payment');
  const pendingOwner = put('accounts', { email: 'pending-cancel@example.invalid' });
  put('sessions', { token: 'pending-cancel-session', accountId: pendingOwner._id, expiresAt: Date.now() + 600000 });
  const pendingDiditBooking = put('bookings', {
    accountId: pendingOwner._id, guestEmail: pendingOwner.email, stripeCheckoutSessionId: 'cs_test_pending_cancel',
    status: 'pending_verification', verificationProvider: 'didit', idVerifyStatus: 'requires_input',
    checkoutPaidAt: Date.now(), checkoutPaymentStatus: 'paid', stripePaymentIntentId: 'pi_pending_cancel', pickupTime: '10:00',
    agreementDocs: [{ kind: 'cancellation', version: '2026-11-v25' }],
    lineItems: [{ listingId: 'pending-cancel-listing', title: 'Camera kit', start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1 }],
    total: 45,
  });
  const pendingCancelView = { token: 'pending-cancel-session', bookingId: pendingDiditBooking._id };
  const pendingSiteReservation = put('reservations', { bookingId: pendingDiditBooking._id, source: 'site', status: 'hold' });
  const unpaidBooking = put('bookings', { accountId: pendingOwner._id, status: 'pending_payment', lineItems: [{ listingId: 'unpaid-cancel-listing', title: 'Camera', start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1 }] });
  const unpaidView = { token: 'pending-cancel-session', bookingId: unpaidBooking._id };
  assert.equal((await requests.context.handler(ctx, unpaidView)).direct, false, 'A booking without direct-checkout authority must not expose the unpaid cancellation control, even with no reservations');
  unpaidBooking.siteOnly = true;
  assert.equal((await requests.context.handler(ctx, unpaidView)).direct, true, 'A direct checkout exposes the cancellation control even before reservation records exist');
  assert(renterChatActions.availableRenterRequestActions(await requests.context.handler(ctx, unpaidView)).some(action => action.kind === 'cancel'), 'An unpaid direct checkout can always be cancelled without signed cancellation timing');
  unpaidBooking.siteOnly = false;
  put('reservations', { bookingId: unpaidBooking._id, source: 'site' });
  assert.equal((await requests.context.handler(ctx, unpaidView)).direct, false, 'Site reservation records do not override the checkout cancellation authority');
  const pendingCancelAdmin = { token: process.env.ADMIN_TOKEN, bookingId: pendingDiditBooking._id };
  const originalCheckoutPaidAt = pendingDiditBooking.checkoutPaidAt;
  pendingDiditBooking.checkoutPaidAt = Date.now() + 86400000;
  assert.equal((await requests.context.handler(ctx, pendingCancelView)).canRequestPaidPendingCancellation, false, 'A future payment cannot expose pending-verification cancellation');
  await assert.rejects(requests.submit.handler(ctx, { ...pendingCancelView, requestId: 'future-cancel-request-0001', kind: 'cancel', detail: 'Please cancel under the accepted terms.', cancellationChoice: 'refund' }), /payment and Didit verification/);
  const futureCancelRequest = put('rental_change_requests', { bookingId: pendingDiditBooking._id, accountId: pendingOwner._id, kind: 'cancel', detail: 'Please cancel under the accepted terms.', createdAt: Date.now(), status: 'pending' });
  await assert.rejects(requests.review.handler(ctx, { ...pendingCancelAdmin, id: futureCancelRequest._id, decision: 'approved', note: 'We approve the cancellation request.' }), /no longer accept/);
  futureCancelRequest.status = 'declined';
  pendingDiditBooking.checkoutPaidAt = originalCheckoutPaidAt;
  pendingSiteReservation.source = 'hygglo';
  assert.equal((await requests.context.handler(ctx, pendingCancelView)).canRequestPaidPendingCancellation, false);
  await assert.rejects(requests.submit.handler(ctx, { ...pendingCancelView, requestId: 'external-paid-pending-cancel', kind: 'cancel',
    detail: 'Please cancel my rental.', cancellationChoice: 'refund' }), /payment and Didit verification/);
  pendingSiteReservation.source = 'site';
  assert.equal((await requests.context.handler(ctx, pendingCancelView)).canRequestPaidPendingCancellation, true,
    'A paid direct Didit booking exposes only a cancellation request while verification is pending');
  const unsupportedTermsBooking = put('bookings', {
    accountId: pendingOwner._id, guestEmail: pendingOwner.email, siteOnly: true, status: 'confirmed', ...diditApproval,
    agreementDocs: [{ kind: 'cancellation', version: 'future-unsupported-v999' }], pickupTime: '10:00',
    lineItems: [{ listingId: 'unsupported-terms-listing', title: 'Camera', start: Date.UTC(2030, 0, 1), end: Date.UTC(2030, 0, 2), qty: 1 }], total: 45,
  });
  const unsupportedTermsView = { token: 'pending-cancel-session', bookingId: unsupportedTermsBooking._id };
  const unsupportedTermsContext = await requests.context.handler(ctx, unsupportedTermsView);
  assert.equal(unsupportedTermsContext.cancellationKind, null, 'Unknown signed cancellation terms do not get a guessed outcome');
  assert.equal(unsupportedTermsContext.canRequestCancellation, false, 'The renter context marks cancellation unavailable when its signed terms cannot be resolved');
  assert.equal(renterChatActions.availableRenterRequestActions(unsupportedTermsContext).some(action => action.kind === 'cancel'), false,
    'The renter and Gaffer action list hides cancellation when the server cannot calculate the accepted outcome');
  const unsupportedTermsPending = put('bookings', {
    ...unsupportedTermsBooking, _id: undefined, status: 'pending_verification', stripeCheckoutSessionId: 'cs_test_unknown_terms', checkoutPaidAt: Date.now(), checkoutPaymentStatus: 'paid',
    verificationProvider: 'didit', idVerifyStatus: 'requires_input', stripePaymentIntentId: 'pi_unknown_terms',
  });
  const unsupportedTermsPendingContext = await requests.context.handler(ctx, { token: 'pending-cancel-session', bookingId: unsupportedTermsPending._id });
  assert.equal(unsupportedTermsPendingContext.canRequestPaidPendingCancellation, true, 'The paid pending-verification state remains identified for cancellation review');
  assert.equal(unsupportedTermsPendingContext.canRequestCancellation, false, 'Missing signed terms still suppress the unsafe pending-verification cancellation option');
  assert.equal(renterChatActions.availableRenterRequestActions(unsupportedTermsPendingContext).some(action => action.kind === 'cancel'), false,
    'A paid pending-verification rental also cannot show a cancellation CTA with unknown terms');
  const unsupportedTermsRows = (tables.get('rental_change_requests') ?? []).length;
  const unsupportedTermsMessages = (tables.get('messages') ?? []).length;
  await assert.rejects(requests.submit.handler(ctx, { ...unsupportedTermsView, requestId: 'unknown-terms-cancel-0001', kind: 'cancel', detail: 'Please cancel my rental.' }), /Cancellation terms are unavailable/);
  assert.equal((tables.get('rental_change_requests') ?? []).length, unsupportedTermsRows, 'Unknown signed terms cannot create a paid cancellation request');
  assert.equal((tables.get('messages') ?? []).length, unsupportedTermsMessages, 'Unknown signed terms cannot send an inaccurate cancellation message');
  await assert.rejects(requests.submit.handler(ctx, { ...pendingCancelView, requestId: 'pending-change-blocked-0001', kind: 'dates', detail: 'Please move the rental to Friday.' }), /Choose a new collection date/,
    'A paid pending-verification renter may request a date change, but still has to choose the new collection date');
  await assert.rejects(requests.submit.handler(ctx, { ...pendingCancelView, requestId: 'pending-handover-blocked-01', kind: 'handover', detail: 'Please change the pickup time.' }), /payment and Didit verification/,
    'A pending verification renter still cannot request handover changes');
  await assert.rejects(requests.submit.handler(ctx, { ...pendingCancelView, requestId: 'pending-cancel-unpaid-0001', kind: 'cancel', detail: 'Please cancel under the accepted terms.', displayedCancellationKind: 'full_refund', displayedCancellationVersion: '2026-11-v25' }),
    /full refund or 100% account credit/, 'The signed cancellation terms require the settlement choice in the full-refund window');
  await requests.submit.handler(ctx, { ...pendingCancelView, requestId: 'pending-cancel-approved-0001', kind: 'cancel', detail: 'Please cancel under the accepted terms.', cancellationChoice: 'refund', displayedCancellationKind: 'full_refund', displayedCancellationVersion: '2026-11-v25' });
  const pendingCancelRequest = tables.get('rental_change_requests').find(row => row.requestId === 'pending-cancel-approved-0001');
  assert.equal(pendingCancelRequest.status, 'pending', 'The renter request does not cancel or settle the paid booking');
  assert.equal(pendingDiditBooking.status, 'pending_verification');
  assert.equal(pendingCancelRequest.cancellationKindAtRequest, 'full_refund');
  assert.equal(pendingCancelRequest.cancellationChoice, 'refund');
  await requests.review.handler(ctx, { ...pendingCancelAdmin, id: pendingCancelRequest._id, decision: 'approved', note: 'We approve cancellation under your accepted terms.' });
  assert.equal(pendingCancelRequest.status, 'approved', 'Only the admin decision approves the cancellation request');
  assert.equal(pendingDiditBooking.status, 'pending_verification', 'Request approval alone does not bypass the guarded settlement action');

  const requestedStart = Date.UTC(2030, 0, 4);
  await requests.submit.handler(ctx, { ...view, requestId: 'request-review-00001', kind: 'dates', detail: 'Reschedule all items together to 2030-01-04. Reason: Could we move the rental to Friday?', proposedStart: requestedStart, displayedDatePreview: { end: requestedStart + 86400000, snapshot: 'fixture-snapshot' } });
  const first = tables.get('rental_change_requests').find(row=>row.requestId==='request-review-00001');
  assert.equal(first.status, 'pending');
  assert.equal(first.requestedStart, requestedStart, 'The exact renter-selected collection date is stored');
  assert.equal(first.requestedEnd, requestedStart + 86400000, 'The existing duration determines and stores the projected return date');
  assert.equal(first.requestedSnapshot, 'fixture-snapshot', 'The availability preview captures the rental controls snapshot');
  assert.equal((await requests.list.handler(ctx, view)).page.find(row=>row._id===first._id).status, 'pending');
  const requestAlert = tables.get('admin_notifications').find(row => row.eventKey === `renter-message:${first.messageId}`);
  assert.equal(requestAlert.kind, 'renter_message', 'A change request uses the existing chat notification channel and unread lifecycle');
  assert.equal(requestAlert.title, 'Rental request · Date change', 'The admin notification identifies the action that needs manual review');
  assert.equal(requestAlert.body, 'Review the renter’s request in the rental chat.', 'The notification points staff to the request without exposing extra renter details');
  const alertUnit = put('inventory_units', { name: 'Date review camera', quantityOwned: 1 });
  const alertListing = put('listings', { title: 'Date review camera', active: true, depositAmount: 10, components: [{ inventoryUnitId: alertUnit._id, qty: 1 }] });
  const alertDay = Math.floor(Date.now()/86400000)*86400000 + 10*86400000;
  const alertAccount = put('accounts', {email:'stock-date-review@example.invalid'});
  const alertToken = 'stock-date-review-session';
  put('sessions',{token:alertToken,accountId:alertAccount._id,expiresAt:Date.now()+3600000});
  const alertBooking = put('bookings',{accountId:alertAccount._id,guestEmail:alertAccount.email,status:'confirmed',...diditApproval,
    returnTime:'18:00',replacementValues:[{listingId:alertListing._id,unitPence:10000}],
    lineItems:[{listingId:alertListing._id,title:alertListing.title,start:alertDay,end:alertDay+86400000,qty:1}]});
  put('reservations', { bookingId: alertBooking._id, inventoryUnitId: alertUnit._id, listingId: alertListing._id, start: alertDay, end: alertDay+86400000, qty: 1, source: 'site', status: 'confirmed' });
  const alertStock = put('rmv2_sync_state', { key: 'shared-stock-v1', status: 'ok', lastSyncedAt: Date.now(), cursor: JSON.stringify({checkedAt:Date.now()}) });
  const alertPreview = await operations.renterReschedulePreview.handler(ctx, { token: alertToken, bookingId: alertBooking._id, start: alertDay+3*86400000, reason: first.detail });
  assert.equal(alertPreview.ok, true, alertPreview.reason);
  const alertCtx = {...ctx,runQuery:(ref,args)=>operations[ref.split('.')[1]].handler(ctx,args)};
  const alertSubmission = await requests.submit.handler(alertCtx,{token:alertToken,bookingId:alertBooking._id,requestId:'stock-date-review-request-01',kind:'dates',
    detail:first.detail,proposedStart:alertPreview.start,displayedDatePreview:{end:alertPreview.end,snapshot:alertPreview.controlsSnapshot}});
  const exactAlert = tables.get('admin_notifications').find(row=>row.eventKey===`renter-message:${alertSubmission.messageId}`);
  assert.ok(await notifications.currentAdminNotification(ctx, exactAlert), 'The current request needs review');
  await db.patch(exactAlert._id, { managerStatus: 'queued', managerAttempts: 0, managerDueAt: 0 });
  const alertClaim = await manager.claim.handler(ctx, { notificationId: exactAlert._id });
  assert.ok(alertClaim?.generation);
  const updatedAt = Date.now();
  const device = put('admin_push_subscriptions', { enabled: true, updatedAt });
  const push = put('admin_push_deliveries', { subscriptionId: device._id, notificationId: exactAlert._id,
    status: 'delivering', claimId: 'request-review-fixture', subscriptionUpdatedAt: updatedAt });
  await db.patch(exactAlert._id, { telegramStatus: 'sending', telegramGeneration: 1 });
  const telegramAttempt = { notificationId: exactAlert._id, generation: 1 };
  const phoneAttempt = { deliveryId: push._id, claimId: push.claimId };
  assert.ok(await ownerTelegram.beforeDelivery.handler(ctx, telegramAttempt));
  assert.ok(await notifications.beforeDelivery.handler(ctx, phoneAttempt));
  const exactRequest=tables.get('rental_change_requests').find(row=>row.messageId===alertSubmission.messageId);
  await requests.review.handler(alertCtx,{token:process.env.ADMIN_TOKEN,bookingId:alertBooking._id,id:exactRequest._id,decision:'approved',note:'We can arrange the requested dates.'});
  assert.equal(await manager.beforeDelivery.handler(ctx,{notificationId:exactAlert._id,generation:alertClaim.generation}),null,'Approval after claim cancels the outdated Manager delivery');
  assert.equal(await ownerTelegram.beforeDelivery.handler(ctx,telegramAttempt),null,'Approval cancels the outdated Telegram delivery');
  assert.equal(await notifications.beforeDelivery.handler(ctx,phoneAttempt),null,'Approval cancels the outdated phone push');
  await db.delete(alertStock._id);
  assert.equal((await requests.list.handler(ctx, { ...admin, admin: true })).page.find(row=>row._id===first._id).requestedSnapshot, 'fixture-snapshot', 'Only admin history receives the execution snapshot');
  assert.equal((await requests.list.handler(ctx, view)).page.find(row=>row._id===first._id).requestedSnapshot, undefined, 'The renter view does not expose the internal snapshot');
  await requests.submit.handler(ctx, { ...view, requestId: 'request-review-00001', kind: 'dates', detail: 'Reschedule all items together to 2030-01-04. Reason: Could we move the rental to Friday?', proposedStart: requestedStart });
  await assert.rejects(requests.submit.handler(ctx, { ...view, requestId: 'request-review-00001', kind: 'dates', detail: 'Reschedule all items together to 2030-01-04. Reason: Could we move the rental to Friday?', proposedStart: requestedStart + 86400000 }), /different change/, 'An idempotency replay cannot alter the proposed date');
  previewResult = { ok: true, start: requestedStart, end: requestedStart + 86400000, controlsSnapshot: 'changed-snapshot' };
  await assert.rejects(requests.review.handler(ctx, { ...admin, id: first._id, decision: 'approved', note: 'We can arrange the requested dates.' }), /changed|fresh date request/, 'A stale booking snapshot cannot be approved');
  previewResult = null;
  assert.equal((await requests.context.handler(ctx, view)).locked, true, 'A pending renter request locks conflicting controls in the renter panel');
  configureStockAuthority(true);
  await assert.rejects(requests.submit.handler(ctx,{...view,requestId:'request-review-00002',kind:'items',detail:'Please change the kit instead.',itemLineIndexes:[0],expectedItemKeys:[itemKey(booking.lineItems[0])]}),/already awaiting the team/,'A renter cannot stack a second change on the same rental');
  for (const token of ['stranger-session', 'expired-session', 'missing-expiry', 'invalid-session']) await assert.rejects(requests.list.handler(ctx, { ...view, token }));
  await assert.rejects(requests.submit.handler(ctx, { ...view, token: 'missing-expiry', requestId: 'missing-expiry-request-01', kind: 'dates', detail: 'Please move my rental to Friday.' }), /sign in/);
  await assert.rejects(requests.list.handler(ctx, { ...view, admin: true }), /unauthorized/);
  await assert.rejects(requests.review.handler(ctx, { ...view, id: first._id, decision: 'approved', note: 'Friday is possible.' }), /unauthorized/);
  await assert.rejects(requests.review.handler(ctx, { ...admin, bookingId: otherBooking._id, id: first._id, decision: 'approved', note: 'Friday is possible.' }), /not available/);
  const competing=put('rental_change_requests',{bookingId:booking._id,accountId:owner._id,kind:'items',detail:'Please change the kit.',createdAt:Date.now(),messageId:'competing-message',status:'pending'});
  configureStockAuthority(true);
  await assert.rejects(requests.review.handler(ctx,{...admin,id:first._id,decision:'approved',note:'Friday is possible.'}),/Resolve the other open request/,'Staff cannot approve two overlapping uncompleted requests');
  await requests.review.handler(ctx,{...admin,id:competing._id,decision:'declined',note:'Please keep the original kit for now.'});
  const declinedForRenter = (await requests.list.handler(ctx, view)).page.find(row => row._id === competing._id);
  assert.equal(declinedForRenter.status, 'declined', 'A renter sees the manual decline in their request history');
  assert.equal(declinedForRenter.decisionNote, 'Please keep the original kit for now.', 'The renter sees the team’s explanation alongside the declined state');
  await db.patch(competing._id, { createdAt: Date.now() - 120000 });
  const before = JSON.stringify(booking), messageCount = tables.get('messages').length;
  const decision = { ...admin, id: first._id, decision: 'approved', note: 'We can arrange Friday. Please confirm the collection time in this chat.' };
  await assert.rejects(requests.review.handler(ctx, { ...decision, note: 'OK' }), /5–1000/);
  const result = await requests.review.handler(ctx, decision);
  assert.equal(JSON.stringify(booking.lineItems), JSON.parse(before).lineItems && JSON.stringify(JSON.parse(before).lineItems));
  assert.equal(booking.status, 'confirmed'); assert.equal(booking.total, 45);
  assert.equal(result.status, 'approved'); assert.equal(first.status, 'approved');
  assert.equal(await notifications.currentAdminNotification(ctx, requestAlert), null, 'Approval retires the request alert immediately');
  assert.ok(await db.get(requestAlert._id), 'The original request alert stays in the audit');
  assert.equal(first.decisionNote, decision.note); assert(first.decidedAt); assert.equal(first.decisionMessageId, result.messageId);
  const reply = tables.get('messages').at(-1);
  assert.equal(reply.accountId, owner._id); assert.equal(reply.bookingId, booking._id);
  assert.equal(reply.meta.changeRequestId, first._id); assert.equal(reply.meta.decision, 'approved'); assert.equal(reply.meta.requestKind, 'dates'); assert.equal(reply.meta.outcome, 'approved');
  assert.equal(reply.meta.requestMessageId, first.messageId, 'The decision binds to the exact original chat request');
  assert.match(reply.text, /unchanged until/); assert.match(reply.text, /settlement separately/);
  assert.equal(tables.get('renter_notifications').at(-1).bookingId, booking._id, 'Decision goes to the real booking notification queue');
  assert.equal(tables.get('messages').length, messageCount + 1);
  assert.equal((await requests.context.handler(ctx,view)).locked,true,'Approval still waits for the separate manager apply action');
  await db.patch(first._id,{execution:{operation:'reschedule',status:'applied'}});
  assert.equal((await requests.context.handler(ctx,view)).locked,false,'An applied request releases the renter change lock');
  const retried = await requests.review.handler(ctx, decision);
  assert.equal(retried.messageId, result.messageId); assert.equal(tables.get('messages').length, messageCount + 1);
  await assert.rejects(requests.review.handler(ctx, { ...decision, decision: 'declined' }), /already been reviewed/);
  await assert.rejects(requests.review.handler(ctx, { ...decision, note: 'A different reply.' }), /already been reviewed/);
  const renter = (await requests.list.handler(ctx, view)).page.find(row=>row._id===first._id);
  assert.equal(renter.decisionNote, decision.note); assert.equal(renter.status, 'approved');
  assert.deepEqual(Object.keys(renter).sort(), ['_id', 'kind', 'detail', 'createdAt', 'cancellationKindAtRequest', 'cancellationTermsVersion', 'cancellationChoice', 'requestedStart', 'requestedEnd', 'requestedSnapshot', 'status', 'decisionNote', 'decidedAt', 'execution'].sort(), 'Renter sees their date proposal while the internal availability snapshot stays private');
  await db.patch(booking._id, { agreementDocs: [{ kind: 'cancellation', version: '2026-11-v21' }], pickupTime: '15:00' });
  await assert.rejects(requests.submit.handler(ctx, { ...view, requestId: 'cancel-request-choice-0001', kind: 'cancel', detail: 'Please cancel my rental under the accepted terms.', displayedCancellationKind: 'full_refund', displayedCancellationVersion: '2026-11-v21' }), /Choose a full refund or 100% account credit/);
  const cancelArgs = { ...view, requestId: 'cancel-request-choice-0001', kind: 'cancel', detail: 'Please cancel my rental under the accepted terms.', cancellationChoice: 'credit', displayedCancellationKind: 'full_refund', displayedCancellationVersion: '2026-11-v21' };
  await requests.submit.handler(ctx, cancelArgs);
  const cancelRequest = tables.get('rental_change_requests').find(row => row.requestId === cancelArgs.requestId);
  assert.equal(cancelRequest.cancellationKindAtRequest, 'full_refund');
  assert.equal(cancelRequest.cancellationTermsVersion, '2026-11-v21');
  assert.equal(cancelRequest.cancellationChoice, 'credit');
  assert.match(tables.get('messages').at(-1).text, /Renter chose 100% account credit/);
  const renterCancellationContext = await requests.context.handler(ctx, view);
  const renterCancellationRow = (await requests.list.handler(ctx, view)).page.find(row => row._id === cancelRequest._id);
  const adminCancellationRow = (await requests.list.handler(ctx, { ...admin, admin: true })).page.find(row => row._id === cancelRequest._id);
  assert.equal(renterCancellationContext.cancellationKind, 'full_refund', 'Renter cancellation options come from the live signed-policy window');
  assert.equal(renterCancellationContext.cancellationTermsVersion, '2026-11-v21');
  assert.equal(renterCancellationRow.status, 'pending');
  assert.equal(adminCancellationRow.status, 'pending', 'Admin and renter views share the same pending request state');
  assert.equal(renterCancellationRow.cancellationKindAtRequest, adminCancellationRow.cancellationKindAtRequest);
  assert.equal(renterCancellationRow.cancellationChoice, adminCancellationRow.cancellationChoice);
  await assert.rejects(requests.review.handler(ctx, { ...view, id: cancelRequest._id, decision: 'approved', note: 'Approve this cancellation under the selected terms.' }), /unauthorized/, 'The renter cannot approve or decline their own request');
  assert.equal(cancelRequest.status, 'pending', 'A request remains pending until the authenticated team decides it');
  await assert.rejects(requests.submit.handler(ctx, { ...cancelArgs, cancellationChoice: 'refund' }), /different change/);
  const visibleCancel = (await requests.list.handler(ctx, view)).page.find(row => row._id === cancelRequest._id);
  assert.equal(visibleCancel.cancellationChoice, 'credit');
  const oldTerms = booking.agreementDocs;
  const decisionMessages = tables.get('messages').length;
  await db.patch(booking._id, { agreementDocs: [{ kind: 'cancellation', version: '2026-11-v22' }] });
  await assert.rejects(requests.review.handler(ctx, { ...admin, id: cancelRequest._id, decision: 'approved', note: 'Cancellation is approved under the renter’s selected option.' }), /terms changed/);
  assert.equal(cancelRequest.status, 'pending', 'Changed terms cannot produce a misleading approval');
  assert.equal(tables.get('messages').length, decisionMessages, 'Changed terms do not notify the renter of an approval');
  await db.patch(booking._id, { agreementDocs: oldTerms });
  const oldItems = booking.lineItems;
  await db.patch(booking._id, { lineItems: [{ ...oldItems[0], start: cancelRequest.createdAt + 86400000 }] });
  await assert.rejects(requests.review.handler(ctx, { ...admin, id: cancelRequest._id, decision: 'approved', note: 'Cancellation is approved under the renter’s selected option.' }), /rental dates changed/);
  assert.equal(cancelRequest.status, 'pending', 'Changed cancellation outcome cannot produce a misleading approval');
  assert.equal(tables.get('messages').length, decisionMessages);
  await db.patch(booking._id, { lineItems: oldItems });
  await requests.review.handler(ctx, { ...admin, id: cancelRequest._id, decision: 'approved', note: 'Cancellation is approved under the renter’s selected option.' });
  assert.equal(booking.status, 'confirmed');
  assert.equal(booking.total, 45, 'manual approval does not execute cancellation or settlement');
  await db.patch(cancelRequest._id,{execution:{operation:'cancellation',status:'applied'}});
  const v22Owner=put('accounts',{email:'request-v22-owner@example.invalid'});
  put('sessions',{token:'v22-owner-session',accountId:v22Owner._id,expiresAt:Date.now()+600000});
  const v22Start=Date.UTC(2030,0,10,15),v22Booking=put('bookings',{accountId:v22Owner._id,guestEmail:v22Owner.email,status:'confirmed',...diditApproval,lineItems:[{start:v22Start,end:v22Start+86400000,qty:1}],pickupTime:'15:00',total:45});
  const v22View={token:'v22-owner-session',bookingId:v22Booking._id};
  await db.patch(v22Booking._id,{agreementDocs:[{kind:'cancellation',version:'2026-11-v22'}]});
  const v22Context=await requests.context.handler(ctx,v22View);
  assert.equal(v22Context.cancellationTermsVersion,'2026-11-v22');
  assert.equal(v22Context.cancellationKind,'full_refund','v22 matches the renter cancellation window of v21');
  await assert.rejects(requests.submit.handler(ctx,{...v22View,requestId:'cancel-v22-choice-0001',kind:'cancel',detail:'Please cancel this rental under my accepted terms.',displayedCancellationKind:'full_refund',displayedCancellationVersion:'2026-11-v22'}),/Choose a full refund or 100% account credit/,'v22 full-refund requests require the same explicit choice as v21');
  const v22Args={...v22View,requestId:'cancel-v22-choice-0001',kind:'cancel',detail:'Please cancel this rental under my accepted terms.',cancellationChoice:'refund',displayedCancellationKind:'full_refund',displayedCancellationVersion:'2026-11-v22'};
  await requests.submit.handler(ctx,v22Args);
  const v22Request=tables.get('rental_change_requests').find(row=>row.requestId===v22Args.requestId);
  assert.equal(v22Request.cancellationTermsVersion,'2026-11-v22','The request preserves the exact v22 snapshot version');
  assert.equal(v22Request.cancellationKindAtRequest,'full_refund');
  assert.equal(v22Request.cancellationChoice,'refund');
  await requests.review.handler(ctx,{...admin,bookingId:v22Booking._id,id:v22Request._id,decision:'approved',note:'Approved under the renter’s saved cancellation choice.'});
  assert.equal(v22Request.status,'approved','Staff review keeps the renter settlement choice linked to the request');
  put('listings', { _id: 'listing-camera', reviewedImageUrls: ['/images/fixture-camera.webp'] });
  const cameraLine = { ...booking.lineItems[0], listingId: 'listing-camera', title: 'Camera kit', qty: 1, lineTotal: 4500, dailyRate: 4500, returnTime: '18:00' };
  await db.patch(booking._id, { lineItems: [cameraLine] });
  const itemChangeArgs = { ...view, requestId: 'item-change-request-0001', kind: 'items', detail: 'Please swap this camera for a smaller kit.', itemLineIndexes: [0], expectedItemKeys: [itemKey(cameraLine)] };
  for (const [caseNumber, indexes] of [[-1], [booking.lineItems.length], [0.5], [0, 0], []].entries()) {
    const beforeRequests = (tables.get('rental_change_requests') ?? []).length;
    const beforeMessages = (tables.get('messages') ?? []).length;
    await assert.rejects(requests.submit.handler(ctx, { ...itemChangeArgs, requestId: `invalid-items-case-${caseNumber}-0001`, itemLineIndexes: indexes }), /Choose one or more items from this rental/);
    assert.equal((tables.get('rental_change_requests') ?? []).length, beforeRequests, 'Invalid item selections cannot create a request');
    assert.equal((tables.get('messages') ?? []).length, beforeMessages, 'Invalid item selections cannot send a message');
  }
  configureStockAuthority(false);
  const offlineContext = await requests.context.handler(ctx, view);
  assert.equal(offlineContext.canRequestKitChange, true, 'A confirmed renter can still ask the team about a kit change while stock coordination is offline');
  assert.equal(offlineContext.canPrepareKitQuote, false, 'The quote capability remains closed without shared-stock authority');
  const offlineItemArgs = { ...itemChangeArgs, requestId: 'item-change-offline-0001' };
  const offlineBookingBefore = JSON.stringify({ status: booking.status, lineItems: booking.lineItems, total: booking.total, paidConfirmedAt: booking.paidConfirmedAt });
  const offlineReservationsBefore = JSON.stringify((tables.get('reservations') ?? []).filter(row => row.bookingId === booking._id));
  const offlineSwapsBefore = (tables.get('rental_item_swaps') ?? []).length;
  const offlineMessagesBefore = tables.get('messages').length;
  await requests.submit.handler(ctx, offlineItemArgs);
  const offlineItemChange = tables.get('rental_change_requests').find(row => row.requestId === offlineItemArgs.requestId);
  assert.equal(offlineItemChange.status, 'pending', 'The request is retained for manual team review');
  assert.deepEqual(offlineItemChange.requestedItems.lineIndexes, [0]);
  const offlineAdminRow = (await requests.list.handler(ctx, { ...admin, admin: true })).page.find(row => row._id === offlineItemChange._id);
  const offlineRenterRow = (await requests.list.handler(ctx, view)).page.find(row => row._id === offlineItemChange._id);
  assert.equal(offlineAdminRow.itemQuoteUnavailable, true, 'Admin history explicitly identifies the request-only stock gate');
  assert.equal(offlineRenterRow.itemQuoteUnavailable, undefined, 'Internal stock-operation state is not exposed in renter history');
  assert.match(tables.get('messages').at(-1).text, /Change kit request:.*Selected items:.*Camera kit/);
  assert.equal(tables.get('messages').length, offlineMessagesBefore + 1, 'The renter request is delivered to the rental chat');
  assert.equal(JSON.stringify({ status: booking.status, lineItems: booking.lineItems, total: booking.total, paidConfirmedAt: booking.paidConfirmedAt }), offlineBookingBefore, 'Submitting a request cannot change booking items, dates, price, payment, or status');
  assert.equal(JSON.stringify((tables.get('reservations') ?? []).filter(row => row.bookingId === booking._id)), offlineReservationsBefore, 'Submitting a request cannot mutate stock reservations');
  assert.equal((tables.get('rental_item_swaps') ?? []).length, offlineSwapsBefore, 'Submitting a request cannot create a payable equipment proposal');
  await requests.review.handler(ctx, { ...admin, id: offlineItemChange._id, decision: 'approved', note: 'We can prepare a fresh equipment quote.' });
  assert.equal(offlineItemChange.status, 'approved', 'Admin review can approve the request for later quotation while shared stock is offline');
  assert.match(tables.get('messages').at(-1).text, /approved your kit-change request for a live quote/i, 'The renter is told the request was approved for quotation, not that the kit changed');
  assert.equal((await requests.list.handler(ctx, { ...admin, admin: true })).page.find(row => row._id === offlineItemChange._id).itemQuoteUnavailable, true, 'The quote gate remains visible after admin review');
  assert.equal(JSON.stringify({ status: booking.status, lineItems: booking.lineItems, total: booking.total, paidConfirmedAt: booking.paidConfirmedAt }), offlineBookingBefore, 'Approval for quotation cannot change booking items, dates, price, payment, or status');
  assert.equal(JSON.stringify((tables.get('reservations') ?? []).filter(row => row.bookingId === booking._id)), offlineReservationsBefore, 'Approval for quotation cannot mutate stock reservations');
  assert.equal((tables.get('rental_item_swaps') ?? []).length, offlineSwapsBefore, 'Approval for quotation cannot create a payable equipment proposal');

  const offlineDeclineOwner = put('accounts', { email: 'offline-kit-decline@example.invalid' });
  put('sessions', { token: 'offline-kit-decline-session', accountId: offlineDeclineOwner._id, expiresAt: Date.now() + 600000 });
  const offlineDeclineBooking = put('bookings', { accountId: offlineDeclineOwner._id, guestEmail: offlineDeclineOwner.email, status: 'confirmed', ...diditApproval, lineItems: [cameraLine], total: 45 });
  const offlineDeclineArgs = { token: 'offline-kit-decline-session', bookingId: offlineDeclineBooking._id, requestId: 'item-change-offline-decline-01', kind: 'items', detail: 'Please change this kit to a smaller camera.', itemLineIndexes: [0], expectedItemKeys: [itemKey(cameraLine)] };
  await requests.submit.handler(ctx, offlineDeclineArgs);
  const offlineDecline = tables.get('rental_change_requests').find(row => row.requestId === offlineDeclineArgs.requestId);
  await requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: offlineDeclineBooking._id, id: offlineDecline._id, decision: 'declined', note: 'We cannot quote this change until stock coordination returns.' });
  assert.equal(offlineDecline.status, 'declined', 'The team can also decline a request while shared stock is offline');
  assert.match(tables.get('messages').at(-1).text, /declined.*kit/i, 'The renter receives the manual decline in the rental conversation');
  assert.equal(offlineDeclineBooking.lineItems[0].title, cameraLine.title, 'Declining leaves the booked item unchanged');
  assert.equal((tables.get('rental_item_swaps') ?? []).length, offlineSwapsBefore, 'Declining creates no equipment proposal');
  assert.equal(JSON.stringify({ status: booking.status, lineItems: booking.lineItems, total: booking.total, paidConfirmedAt: booking.paidConfirmedAt }), offlineBookingBefore);
  assert.equal(JSON.stringify((tables.get('reservations') ?? []).filter(row => row.bookingId === booking._id)), offlineReservationsBefore);
  assert.equal((tables.get('rental_item_swaps') ?? []).length, offlineSwapsBefore);
  await db.patch(offlineItemChange._id, { createdAt: Date.now() - 60001 });
  configureStockAuthority(true);
  assert.equal((await requests.context.handler(ctx, view)).canRequestKitChange, true, 'The renter request remains available when shared-stock authority is online');
  assert.equal((await requests.context.handler(ctx, view)).canPrepareKitQuote, true, 'A live quote may be prepared only with feature and shared-stock authority enabled');
  await requests.submit.handler(ctx, itemChangeArgs);
  const itemChange = tables.get('rental_change_requests').find(row => row.requestId === itemChangeArgs.requestId);
  assert.equal((await requests.list.handler(ctx, { ...admin, admin: true })).page.find(row => row._id === itemChange._id).itemQuoteUnavailable, false, 'The live quote gate clears when shared stock authority is qualified');
  assert.deepEqual(itemChange.requestedItems.lineIndexes, [0], 'The selected booked item index is stored for retry identity');
  assert.deepEqual(itemChange.requestedItems.selections[0], {
    originalIndex: 0, listingId: 'listing-camera', title: 'Camera kit', qty: 1, snapshotKey: itemKey(cameraLine),
    start: cameraLine.start, end: cameraLine.end, lineTotal: 4500, dailyRate: 4500, returnTime: '18:00',
  }, 'The request stores the selected item snapshot, not only its fragile array index');
  assert.match(tables.get('messages').at(-1).text, /Camera kit \(booked return.*18:00\)/, 'The chat records the selected item and its original return time once');
  assert.deepEqual(tables.get('messages').at(-1).meta.kitRequest, {
    detail: itemChangeArgs.detail,
    count: 1,
    items: [{ title: 'Camera kit', qty: 1, end: cameraLine.end, returnTime: '18:00', imageSources: ['/images/fixture-camera.webp'] }],
  }, 'The submitted message carries a public listing photo and original deadline, without a quote or payment state');
  let listedItemChange = (await requests.list.handler(ctx, { ...admin, admin: true })).page.find(row => row._id === itemChange._id);
  assert.deepEqual(listedItemChange.itemChangeItems, [{ lineIndex: 0, title: 'Camera kit', qty: 1, imageSources: ['/images/fixture-camera.webp'] }], 'Admin history shows the renter’s original selected item and its public listing photo');
  itemChange.requestedItems.selections[0].title = 'Camera kit | tags: internal camera';
  for (const viewer of [{ ...admin, admin: true }, view]) {
    const history = await requests.list.handler(ctx, { ...viewer, paginationOpts: { numItems: 30, cursor: null } });
    assert.equal(history.page.find(row => row._id === itemChange._id).itemChangeItems[0].title, 'Camera kit', 'Request history does not expose listing search tags');
  }
  assert.equal(itemChange.requestedItems.selections[0].title, 'Camera kit | tags: internal camera', 'Displaying history does not rewrite the recorded item');
  itemChange.requestedItems.selections[0].title = 'Camera kit';
  assert.deepEqual(listedItemChange.currentLineIndexes, [0]);
  assert.equal(listedItemChange.itemSelectionStale, false);
  await db.patch(booking._id, { lineItems: [{ ...cameraLine, listingId: 'listing-other', title: 'Other kit' }, cameraLine] });
  listedItemChange = (await requests.list.handler(ctx, { ...admin, admin: true })).page.find(row => row._id === itemChange._id);
  assert.deepEqual(listedItemChange.currentLineIndexes, [1], 'A matching selected item is followed safely when an unrelated line is inserted before it');
  assert.equal(listedItemChange.itemSelectionStale, false);
  await assert.rejects(requests.submit.handler(ctx, { ...itemChangeArgs, itemLineIndexes: [] }), /different change|one or more items/);
  assert.equal((await requests.context.handler(ctx, view)).locked, true, 'An item change stays locked until the team reviews it');
  await requests.review.handler(ctx, { ...admin, id: itemChange._id, decision: 'approved', note: 'Approved to prepare a fresh equipment quote.' });
  assert.equal(itemChange.status, 'approved');
  assert.equal((await requests.context.handler(ctx, view)).locked, false, 'Manual approval releases the request lock; a live item quote then owns the operation lock');
  assert.match(tables.get('messages').at(-1).text, /approved your kit-change request for a live quote/);
  const replacement = { ...cameraLine, listingId: 'listing-replacement', title: 'Replacement camera', lineInstanceId: 'replacement-identity' };
  const appliedSwap = put('rental_item_swaps', { bookingId: booking._id, accountId: owner._id, linkedChangeRequestId: itemChange.requestId,
    status: 'applied', acceptedAt: Date.now() - 3000, acceptanceText: 'Accepted', lineIndex: 1, oldLine: { ...cameraLine, pickupTime: booking.pickupTime }, newLine: replacement });
  await db.patch(booking._id, { lineItems: [booking.lineItems[0], replacement], activeItemSwapId: appliedSwap._id });
  const swapReceipt = put('swap_stock_applied_receipts', { swapId: appliedSwap._id, bookingId: booking._id, deliveryState: 'pending', appliedAt: Date.now() - 2000 });
  const kitHistory = async viewer => (await requests.list.handler(ctx, { ...viewer, paginationOpts: { numItems: 30, cursor: null } })).page.find(row => row._id === itemChange._id);
  assert.notEqual((await kitHistory(view)).equipmentChangeCompleted, true, 'A local equipment update alone does not finish the request');
  await db.patch(swapReceipt._id, { deliveryState: 'acknowledged', acknowledgedAt: Date.now() - 1200, confirmationSentAt: Date.now() - 1000, stockRisk: true });
  assert.notEqual((await kitHistory(view)).equipmentChangeCompleted, true, 'A Manager acknowledgement under stock review is not completion');
  await db.patch(swapReceipt._id, { stockRisk: false });
  assert.notEqual((await kitHistory(view)).equipmentChangeCompleted, true, 'A still-fenced equipment operation cannot finish the request');
  await db.patch(booking._id, { activeItemSwapId: undefined });
  for (const viewer of [{ ...admin, admin: true }, view]) {
    const row = await kitHistory(viewer);
    assert.equal(row.itemSelectionStale, false, 'A completed request no longer asks for the original item again');
    assert.equal(row.equipmentChangeCompleted, true, 'An exact settled quote with confirmed stock finishes the request after the old item is replaced');
    assert.equal(row.currentLineIndexes, undefined, 'A completed request cannot be prepared again');
  }
  await db.patch(appliedSwap._id, { linkedChangeRequestId: 'unrelated-item-change-request' });
  assert.equal((await kitHistory(view)).equipmentChangeCompleted, false, 'An unrelated settled kit change cannot close this request');
  await db.patch(appliedSwap._id, { linkedChangeRequestId: itemChange.requestId });
  await db.patch(appliedSwap._id, { accountId: stranger._id });
  assert.equal((await kitHistory(view)).equipmentChangeCompleted, false, 'A settled quote under a different account cannot finish this request');
  await db.patch(appliedSwap._id, { accountId: owner._id });
  const selectedItems = itemChange.requestedItems;
  await db.patch(itemChange._id, { requestedItems: { lineIndexes: [0, 1], selections: [{ ...selectedItems.selections[0], originalIndex: 0 }, { ...replacement, originalIndex: 1 }] } });
  assert.equal((await kitHistory(view)).equipmentChangeCompleted, false, 'Settling a subset of the selected lines cannot finish the whole request');
  await db.patch(itemChange._id, { requestedItems: selectedItems });
  await db.patch(booking._id, { lineItems: [booking.lineItems[0], cameraLine] });
  const activeItemOwner = put('accounts', { email: 'active-item-request@example.invalid' });
  put('sessions', { token: 'active-item-session', accountId: activeItemOwner._id, expiresAt: Date.now() + 600000 });
  const activeItemLine = { listingId: 'active-camera', title: 'Camera already out', start: Date.UTC(2030, 1, 1), end: Date.UTC(2030, 1, 2), qty: 1, lineTotal: 250 };
  const activeItemBooking = put('bookings', { accountId: activeItemOwner._id, guestEmail: activeItemOwner.email, status: 'active', ...diditApproval, lineItems: [activeItemLine], total: 250 });
  const activeItemArgs = { token: 'active-item-session', bookingId: activeItemBooking._id, requestId: 'active-item-request-0001', kind: 'items', detail: 'Please replace the camera currently on rent.', itemLineIndexes: [0] };
  assert.equal((await requests.context.handler(ctx, { token: 'active-item-session', bookingId: activeItemBooking._id })).canRequestKitChange, false, 'An active rental never gets the pre-pickup kit-change request control');
  await assert.rejects(requests.submit.handler(ctx, activeItemArgs), /only be requested before pickup/i, 'A direct mutation cannot create an unapprovable active-rental item request');
  assert.equal(tables.get('rental_change_requests').some(row => row.requestId === activeItemArgs.requestId), false, 'The active-rental request is rejected before persistence');
  const activeItemRequest = put('rental_change_requests', { bookingId: activeItemBooking._id, accountId: activeItemOwner._id, kind: 'items', detail: activeItemArgs.detail, requestId: activeItemArgs.requestId, messageId: 'legacy-active-item-request', createdAt: Date.now(), requestedItems: { lineIndexes: [0], selections: [{ originalIndex: 0, ...activeItemLine }] }, status: 'pending' });
  const activeBookingBeforeReview = JSON.stringify({ status: activeItemBooking.status, lineItems: activeItemBooking.lineItems, total: activeItemBooking.total });
  const activeReservationsBeforeReview = JSON.stringify((tables.get('reservations') ?? []).filter(row => row.bookingId === activeItemBooking._id));
  const activeMessagesBeforeReview = tables.get('messages').length;
  const activeAdmin = { token: process.env.ADMIN_TOKEN, bookingId: activeItemBooking._id };
  await assert.rejects(requests.review.handler(ctx, { ...activeAdmin, id: activeItemRequest._id, decision: 'approved', note: 'We can prepare an equipment quote.' }), /only be approved before pickup.*already active/i);
  assert.equal(activeItemRequest.status, 'pending', 'an active-rental item change cannot be left approved without a quote path');
  assert.equal(JSON.stringify({ status: activeItemBooking.status, lineItems: activeItemBooking.lineItems, total: activeItemBooking.total }), activeBookingBeforeReview, 'rejected approval leaves active booking dates, items and charges unchanged');
  assert.equal(JSON.stringify((tables.get('reservations') ?? []).filter(row => row.bookingId === activeItemBooking._id)), activeReservationsBeforeReview, 'rejected approval makes no stock reservation changes');
  assert.equal(tables.get('messages').length, activeMessagesBeforeReview, 'rejected approval sends no false live-quote message');
  await requests.review.handler(ctx, { ...activeAdmin, id: activeItemRequest._id, decision: 'declined', note: 'Please use the rental case workflow for an in-rental replacement.' });
  assert.equal(activeItemRequest.status, 'declined', 'staff can still decline an active-rental item change');
  assert.equal(JSON.stringify({ status: activeItemBooking.status, lineItems: activeItemBooking.lineItems, total: activeItemBooking.total }), activeBookingBeforeReview, 'declining the request leaves the active rental unchanged');
  assert.equal(JSON.stringify((tables.get('reservations') ?? []).filter(row => row.bookingId === activeItemBooking._id)), activeReservationsBeforeReview, 'declining the request leaves stock unchanged');
  const staleOwner = put('accounts', { email: 'stale-item-request@example.invalid' });
  put('sessions', { token: 'stale-item-session', accountId: staleOwner._id, expiresAt: Date.now() + 600000 });
  const staleLine = { listingId: 'listing-stale', title: 'Original camera', start: Date.UTC(2030, 1, 10), end: Date.UTC(2030, 1, 11), qty: 1, lineTotal: 2500, returnTime: '18:00' };
  const staleBooking = put('bookings', { accountId: staleOwner._id, guestEmail: staleOwner.email, status: 'confirmed', ...diditApproval, lineItems: [staleLine], total: 25 });
  const staleArgs = { token: 'stale-item-session', bookingId: staleBooking._id, requestId: 'stale-item-selection-0001', kind: 'items', detail: 'Please change this camera to another kit.', itemLineIndexes: [0], expectedItemKeys: [itemKey(staleLine)] };
  await requests.submit.handler(ctx, staleArgs);
  const staleRequest = tables.get('rental_change_requests').find(row => row.requestId === staleArgs.requestId);
  await db.patch(staleBooking._id, { lineItems: [{ ...staleLine, title: 'A different camera' }] });
  assert.equal((await requests.submit.handler(ctx, staleArgs)).messageId, staleRequest.messageId, 'An exact retry returns the original receipt even after the kit changes');
  const receiptArgs = { token: staleArgs.token, bookingId: staleArgs.bookingId, requestId: staleArgs.requestId };
  await db.patch(staleBooking._id, { status: 'returned' });
  assert.deepEqual(await requests.customerReceipt.handler(ctx, receiptArgs), { messageId: staleRequest.messageId }, 'A closed rental can still confirm the original request');
  assert.equal(await requests.customerReceipt.handler(ctx, { ...receiptArgs, requestId: 'original-request-missing' }), null, 'A request that never arrived has no receipt');
  assert.equal(await requests.customerReceipt.handler(ctx, { ...receiptArgs, token: 'expired-session' }), null);
  assert.equal(await requests.customerReceipt.handler(ctx, { ...receiptArgs, token: 'owner-session', bookingId: booking._id }), null, 'A renter cannot use their own booking to read another renter’s request');
  await assert.rejects(requests.customerReceipt.handler(ctx, { ...receiptArgs, token: 'owner-session' }), /not found|not available|access/i);
  await db.patch(staleBooking._id, { status: 'confirmed' });
  const staleAdmin = { token: process.env.ADMIN_TOKEN, bookingId: staleBooking._id, admin: true, paginationOpts: { numItems: 30, cursor: null } };
  const staleListRow = (await requests.list.handler(ctx, staleAdmin)).page.find(row => row._id === staleRequest._id);
  assert.equal(staleListRow.itemSelectionStale, true, 'Admin history detects that the requested kit item changed');
  assert.equal(staleListRow.currentLineIndexes, undefined, 'A changed selection never points the admin at another current line');
  const staleRenterHistory = await requests.list.handler(ctx, { token: staleArgs.token, bookingId: staleArgs.bookingId, paginationOpts: { numItems: 10, cursor: null } });
  const staleRenterRow = staleRenterHistory.page.find(row => row._id === staleRequest._id);
  assert.equal(staleRenterRow.itemSelectionStale, true, 'The renter receives the scoped stale selection state');
  assert.equal(staleRenterRow.currentLineIndexes, undefined, 'The renter does not receive internal matching line indexes');
  await assert.rejects(requests.review.handler(ctx, { ...staleAdmin, id: staleRequest._id, decision: 'approved', note: 'We can prepare the requested equipment quote.' }), /selected items have changed/);
  assert.equal(staleRequest.status, 'pending', 'A stale item selection cannot be approved for quoting');
  const legacy = put('rental_change_requests', { bookingId: booking._id, accountId: owner._id, kind: 'items', detail: 'Please add another camera.', createdAt: Date.now(), messageId: 'old-message' });
  assert.equal((await requests.list.handler(ctx, view)).page[0].status, 'pending');
  await requests.review.handler(ctx, { ...admin, id: legacy._id, decision: 'declined', note: 'The extra camera is reserved. We can discuss an alternative.' });
  assert.equal(legacy.status, 'declined'); assert.match(tables.get('messages').at(-1).text, /declined.*kit/);
  const legacyDate = put('rental_change_requests', { bookingId: booking._id, accountId: owner._id, kind: 'dates', detail: 'Please move my rental to Friday.', createdAt: Date.now(), messageId: 'old-date-message', status: 'pending' });
  const legacyDateMessages = tables.get('messages').length;
  await assert.rejects(requests.review.handler(ctx, { ...admin, id: legacyDate._id, decision: 'approved', note: 'We can move the rental.' }), /date request is incomplete/);
  assert.equal(legacyDate.status, 'pending', 'A date request without a verified proposal cannot be approved');
  assert.equal(tables.get('messages').length, legacyDateMessages, 'No misleading approval message is sent');
  await requests.review.handler(ctx, { ...admin, id: legacyDate._id, decision: 'declined', note: 'Please send a new date request using the rental controls.' });
  assert.equal(legacyDate.status, 'declined', 'An incomplete request can still be declined');
  const legacyExtension = put('rental_change_requests', { bookingId: booking._id, accountId: owner._id, kind: 'extension', detail: 'Please extend the rental.', createdAt: Date.now(), messageId: 'old-extension-message' });
  await assert.rejects(requests.submit.handler(ctx, { ...view, requestId: 'generic-extension-0001', kind: 'extension', detail: 'Please extend the rental.' }), /extension panel.*priced extension/);
  await assert.rejects(requests.review.handler(ctx, { ...admin, id: legacyExtension._id, decision: 'approved', note: 'Agreed to extend this rental.' }), /free-text request has no availability or price quote/);
  await requests.review.handler(ctx, { ...admin, id: legacyExtension._id, decision: 'declined', note: 'Please use the priced extension request in the rental controls.' });
  assert.equal(legacyExtension.status, 'declined', 'An old free-text extension can still be safely declined');
  put('rental_change_requests', { bookingId: booking._id, accountId: owner._id, kind: 'extension', detail: 'Old approved free-text extension.', createdAt: Date.now(), messageId: 'old-approved-extension-message', status: 'approved' });
  assert.equal((await requests.context.handler(ctx, view)).locked, false, 'A historical approval without a priced extension no longer locks renter controls');
  const stale = put('rental_change_requests', { bookingId: booking._id, accountId: owner._id, kind: 'cancel', detail: 'Please cancel the booking.', createdAt: Date.now(), messageId: 'stale-message' });
  await db.patch(booking._id, { status: 'active' });
  await assert.rejects(requests.review.handler(ctx, { ...admin, id: stale._id, decision: 'approved', note: 'Agreed cancellation request.' }), /early return/);
  await db.patch(booking._id, { status: 'returned' });
  await assert.rejects(requests.review.handler(ctx, { ...admin, id: stale._id, decision: 'approved', note: 'Agreed cancellation request.' }), /no longer/);
  await requests.review.handler(ctx, { ...admin, id: stale._id, decision: 'declined', note: 'The rental has already been returned. Contact us about settlement.' });
  const foreign = put('rental_change_requests', { bookingId: booking._id, accountId: stranger._id, kind: 'items', detail: 'Foreign private detail', createdAt: Date.now(), messageId: 'foreign-message' });
  assert(!(await requests.list.handler(ctx, view)).page.some(r => r._id === foreign._id));
  await assert.rejects(requests.review.handler(ctx, { ...admin, id: foreign._id, decision: 'declined', note: 'Account identity mismatch.' }), /not available/);
  for (let i = 0; i < 35; i++) put('rental_change_requests', { bookingId: booking._id, accountId: owner._id, kind: 'dates', detail: 'History request ' + i, createdAt: i, messageId: 'history-message' });
  const history = await requests.list.handler(ctx, { ...admin, admin: true });
  assert.equal(history.page.length, 30); assert.equal(history.isDone, false);
  assert.equal(history.page[0].detail, 'History request 34');
  const historyBlockers = await requests.blockingActions.handler(ctx, { token: admin.token, bookingId: booking._id });
  assert.equal(historyBlockers.ready, true); assert.equal(historyBlockers.dates, true, 'Admin blockers include unresolved requests beyond the first display page');
  let blockerReads = 0;
  const guardedContext = { ...ctx, db: { ...db,
    get: async (...args) => { blockerReads++; return db.get(...args); },
    query: (...args) => { blockerReads++; return db.query(...args); },
  } };
  for (const token of ['', 'renter-session', `${admin.token} `]) {
    await assert.rejects(requests.blockingActions.handler(guardedContext, { token, bookingId: booking._id }), /unauthorized/);
  }
  assert.equal(blockerReads, 0, 'An unauthorized blocker query cannot read booking or request data');
  const exclusionBooking = put('bookings', { accountId: owner._id, status: 'confirmed', lineItems: [] });
  const exclusionOtherBooking = put('bookings', { accountId: owner._id, status: 'confirmed', lineItems: [] });
  const exclusion = put('rental_change_requests', { bookingId: exclusionBooking._id, kind: 'dates', status: 'approved' });
  const exclusionOther = put('rental_change_requests', { bookingId: exclusionOtherBooking._id, kind: 'dates', status: 'approved' });
  const exclusionArgs = { bookingId: exclusionBooking._id, ignoreRequestId: exclusion._id, expectedKind: 'dates' };
  assert.equal((await requests.blockingActionsInternal.handler(ctx, exclusionArgs)).dates, false);
  await assert.rejects(requests.blockingActionsInternal.handler(ctx, { ...exclusionArgs, ignoreRequestId: exclusionOther._id }), /approved matching request/);
  await assert.rejects(requests.blockingActionsInternal.handler(ctx, { ...exclusionArgs, expectedKind: 'cancel' }), /approved matching request/);
  await assert.rejects(requests.blockingActionsInternal.handler(ctx, { ...exclusionArgs, expectedKind: undefined }), /approved matching request/);
  await db.patch(exclusion._id, { status: 'pending' });
  await assert.rejects(requests.blockingActionsInternal.handler(ctx, exclusionArgs), /approved matching request/);
  const older=await requests.list.handler(ctx,{...admin,admin:true,paginationOpts:{numItems:30,cursor:history.continueCursor}});
  assert(older.page.some(r=>r._id===first._id));assert(older.isDone);
  assert(!older.page.some(r=>history.page.some(h=>h._id===r._id)));
  await assert.rejects(requests.list.handler(ctx,{...admin,admin:true,paginationOpts:{numItems:10000,cursor:null}}),/1–50/);
  const tooMuchHistoryBooking = put('bookings', { accountId: owner._id, status: 'confirmed', lineItems: [] });
  for (let i = 0; i < 201; i++) put('rental_change_requests', { bookingId: tooMuchHistoryBooking._id, accountId: owner._id, kind: 'handover', detail: 'Archived request ' + i, createdAt: i, messageId: `long-history-${i}`, status: 'declined' });
  const overflowBlockers = await requests.blockingActions.handler(ctx, { token: admin.token, bookingId: tooMuchHistoryBooking._id });
  assert.equal(overflowBlockers.ready, false, 'A blocker summary never treats a truncated history as complete');
  assert.equal(overflowBlockers.handover, true, 'An incomplete bounded summary fails closed for direct handover edits');
  const timeOwner=put('accounts',{email:'handover-owner@example.invalid'});
  put('sessions',{token:'handover-owner-session',accountId:timeOwner._id,expiresAt:Date.now()+600000});
  const timeStart=Date.UTC(2030,1,15,15),timeBooking=put('bookings',{accountId:timeOwner._id,guestEmail:timeOwner.email,status:'confirmed',...diditApproval,lineItems:[
    {listingId:'handover-camera',title:'Camera kit',start:timeStart,end:timeStart+86400000,qty:1,pickupTime:'10:00',returnTime:'18:00'},
    {listingId:'handover-lens',title:'Lens set',start:timeStart,end:timeStart+86400000,qty:2,pickupTime:'10:00',returnTime:'18:00'},
  ],total:80});
  const timeView={token:'handover-owner-session',bookingId:timeBooking._id},timeAdmin={token:process.env.ADMIN_TOKEN,bookingId:timeBooking._id,admin:true,paginationOpts:{numItems:30,cursor:null}};
  const handoverPreviewArgs={bookingId:timeBooking._id,lineIndexes:[1],kind:'return',time:'19:00',reason:'The shoot is running late.'};
  await assert.rejects(operations.previewHandoverTimes.handler(ctx,{...handoverPreviewArgs,token:'wrong-admin-token'}),/Unauthorized/,'Admin approval preview requires the owner credential');
  await assert.rejects(operations.renterHandoverPreview.handler(ctx,{...handoverPreviewArgs,token:process.env.ADMIN_TOKEN}),/sign in/,'The admin credential is not accepted as a renter session');
  const timeRequestArgs={...timeView,requestId:'handover-return-request-001',kind:'handover',detail:'I need to return the lens after the later shoot wraps.',handoverKind:'return',handoverTime:'19:00',handoverLineIndexes:[1],expectedItemKeys:[itemKey(timeBooking.lineItems[1])],displayedHandoverSnapshot:'fixture-snapshot'};
  await assert.rejects(requests.submit.handler(ctx,{...timeRequestArgs,displayedHandoverSnapshot:'previous-rental-snapshot'}),error=>error.data?.code==='HANDOVER_PREVIEW_CHANGED','A newer availability snapshot requires another review before sending');
  assert.equal((tables.get('messages')??[]).filter(message=>message.bookingId===timeBooking._id).length,0);
  await requests.submit.handler(ctx,timeRequestArgs);
  const timeRequest=tables.get('rental_change_requests').find(row=>row.requestId===timeRequestArgs.requestId);
  assert.equal(timeRequest.status,'pending');assert.deepEqual(timeRequest.requestedHandover,{lineIndexes:[1],kind:'return',time:'19:00'});assert.equal(timeRequest.requestedSnapshot,'fixture-snapshot');
  const timeBlockers = await requests.blockingActions.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: timeBooking._id });
  assert.equal(timeBlockers.handover, true, 'The authoritative admin summary exposes a pending renter time change');
  await assert.rejects(operations.changeHandoverTimes.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: timeBooking._id, requestId: 'direct-handover-edit-001', lineIndexes: [1], kind: 'return', time: '20:00', expectedSnapshot: 'fixture-snapshot', reason: 'The team changed the requested time.' }), /renter request is still awaiting/, 'The direct admin mutation cannot bypass a pending renter handover request');
  await assert.rejects(operations.reschedule.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: timeBooking._id, start: timeStart + 2 * 86400000, end: timeStart + 3 * 86400000, reason: 'The team changed dates directly.', expectedSnapshot: 'fixture-snapshot' }), /renter request is still awaiting/, 'Direct date edits also wait for the unresolved renter request');
  await assert.rejects(bookings.adminSetStatus.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: timeBooking._id, status: 'active' }), /renter request is still awaiting/, 'An admin cannot record pickup while a renter change request is unresolved');
  assert.match(tables.get('messages').at(-1).text,/Return time requested: 19:00 for 2× Lens set/);
  const savedReturn=timeBooking.lineItems[1].returnTime;
  await requests.submit.handler(ctx,timeRequestArgs);
  assert.equal(tables.get('messages').filter(message=>message.bookingId===timeBooking._id).length,1,'An exact renter retry does not create another request message');
  await assert.rejects(requests.submit.handler(ctx,{...timeRequestArgs,handoverTime:'20:00'}),/different change/);
  await assert.rejects(requests.submit.handler(ctx,{...timeRequestArgs,displayedHandoverSnapshot:'unreviewed-rental-snapshot'}),/different change/);
  const listedTimeRequest=(await requests.list.handler(ctx,{...timeView,paginationOpts:{numItems:30,cursor:null}})).page.find(row=>row._id===timeRequest._id);
  assert.equal(listedTimeRequest.requestedHandover.time,'19:00');assert.deepEqual(listedTimeRequest.handoverItems.map(item=>[item.title,item.qty]),[['Lens set',2]]);
  timeRequest.requestedHandoverItems[0].title = 'Lens set | tags: internal lens';
  for (const viewer of [timeView, timeAdmin]) {
    const history = await requests.list.handler(ctx, { ...viewer, paginationOpts: { numItems: 30, cursor: null } });
    assert.equal(history.page.find(row => row._id === timeRequest._id).handoverItems[0].title, 'Lens set', 'Time-change history does not expose listing search tags');
  }
  assert.equal(timeRequest.requestedHandoverItems[0].title, 'Lens set | tags: internal lens', 'Displaying history preserves the recorded handover item');
  timeRequest.requestedHandoverItems[0].title = 'Lens set';
  timeBooking.lineItems.reverse();
  for (const viewer of [timeView, timeAdmin]) {
    const history = await requests.list.handler(ctx, {...viewer, paginationOpts:{numItems:30,cursor:null}});
    assert.deepEqual(history.page.find(row=>row._id===timeRequest._id).handoverItems,[{title:'Lens set',qty:2}], 'Request history keeps the selected item after kit order changes');
  }
  const savedHandoverItems = timeRequest.requestedHandoverItems;
  delete timeRequest.requestedHandoverItems;
  const legacyHistory = await requests.list.handler(ctx, {...timeView, paginationOpts:{numItems:30,cursor:null}});
  assert.equal(legacyHistory.page.find(row=>row._id===timeRequest._id).handoverItems,undefined, 'Older requests never guess an item from a changed index');
  timeRequest.requestedHandoverItems = savedHandoverItems;
  timeBooking.lineItems.reverse();
  timeBooking.accountId = stranger._id;
  await assert.rejects(requests.list.handler(ctx, {...timeView, paginationOpts:{numItems:30,cursor:null}}), /not available to your account/, 'The former owner cannot see historical item details after transfer');
  const transferredHistory = await requests.list.handler(ctx, {token:'stranger-session', bookingId:timeBooking._id, paginationOpts:{numItems:30,cursor:null}});
  assert.equal(transferredHistory.page.some(row=>row._id===timeRequest._id),false, 'The new owner cannot see the previous account’s request');
  const transferredAdminHistory = await requests.list.handler(ctx,timeAdmin);
  assert.deepEqual(transferredAdminHistory.page.find(row=>row._id===timeRequest._id).handoverItems,[{title:'Lens set',qty:2}], 'Admins retain access to the request history');
  timeBooking.accountId = timeOwner._id;
  assert.equal((await requests.context.handler(ctx,timeView)).locked,true,'A pending time proposal locks conflicting renter controls');
  previewResult={ok:true,controlsSnapshot:'stale-handover-snapshot',lineIndexes:[1],kind:'return',time:'19:00'};
  await assert.rejects(requests.review.handler(ctx,{...timeAdmin,id:timeRequest._id,decision:'approved',note:'Approved if return availability holds.'}),/changed|fresh time request/);
  previewResult=null;
  const timeBookingBefore=structuredClone(timeBooking);const timeReservationRows=JSON.stringify(tables.get('reservations')??[]);
  await requests.review.handler(ctx,{...timeAdmin,id:timeRequest._id,decision:'approved',note:'Approved for 19:00 return; apply the update below.'});
  assert.equal(timeRequest.status,'approved');assert.equal(timeBooking.lineItems[1].returnTime,savedReturn,'Approval alone does not change the agreed rental time');
  assert.equal(JSON.stringify(tables.get('reservations')??[]),timeReservationRows,'Approval alone does not move inventory');
  await requests.review.handler(ctx,{...timeAdmin,id:timeRequest._id,decision:'approved',note:'Approved for 19:00 return; apply the update below.'});
  assert.equal(tables.get('messages').filter(message=>message.bookingId===timeBooking._id).length,2,'Approval replay does not duplicate the team reply');
  const declineOwner=put('accounts',{email:'handover-decline@example.invalid'});put('sessions',{token:'handover-decline-session',accountId:declineOwner._id,expiresAt:Date.now()+600000});
  const declineBooking=put('bookings',{accountId:declineOwner._id,guestEmail:declineOwner.email,status:'active',...diditApproval,lineItems:[{listingId:'active-kit',title:'Active camera kit',start:timeStart,end:timeStart+86400000,qty:1,pickupTime:'10:00',returnTime:'18:00'}],total:50});
  const declineView={token:'handover-decline-session',bookingId:declineBooking._id};
  await requests.submit.handler(ctx,{...declineView,requestId:'handover-decline-request-01',kind:'handover',detail:'The shoot is running late this evening.',handoverKind:'return',handoverTime:'19:00',handoverLineIndexes:[0],expectedItemKeys:[itemKey(declineBooking.lineItems[0])],displayedHandoverSnapshot:'fixture-snapshot'});
  const declineRequest=tables.get('rental_change_requests').find(row=>row.requestId==='handover-decline-request-01');const declineBefore=JSON.stringify({status:declineBooking.status,total:declineBooking.total,lineItems:declineBooking.lineItems});const declineReservations=JSON.stringify((tables.get('reservations')??[]).filter(row=>row.bookingId===declineBooking._id));
  await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:declineBooking._id,id:declineRequest._id,decision:'declined',note:'The return slot is not available; please keep the scheduled time.'});
  assert.equal(JSON.stringify({status:declineBooking.status,total:declineBooking.total,lineItems:declineBooking.lineItems}),declineBefore,'Declining a time request leaves booking terms unchanged');assert.equal(JSON.stringify((tables.get('reservations')??[]).filter(row=>row.bookingId===declineBooking._id)),declineReservations,'Declining a time request leaves inventory unchanged');assert.equal(declineBooking.lineItems[0].returnTime,'18:00');
  assert.equal(timeBookingBefore.lineItems[0].pickupTime,'10:00','The saved proposal does not alter the other line handover');
  assert(!jobs.some(j => /refund|cancel|checkout|hold/i.test(j[1])), 'Review cannot trigger bank or rental settlement');
  const combinedOwner=put('accounts',{email:'approve-and-apply@example.invalid'});
  const combinedStart=Date.UTC(2030,1,20,15);
  const combinedBooking=put('bookings',{accountId:combinedOwner._id,guestEmail:combinedOwner.email,status:'confirmed',...diditApproval,lineItems:[{listingId:'combined-camera',title:'Camera kit',start:combinedStart,end:combinedStart+86400000,qty:1,pickupTime:'10:00',returnTime:'18:00'}],total:65});
  const combinedRequest=put('rental_change_requests',{bookingId:combinedBooking._id,accountId:combinedOwner._id,kind:'dates',detail:'Move the rental to the requested date.',requestId:'combined-date-request-0001',createdAt:Date.now(),messageId:'combined-date-message',status:'pending',requestedStart:combinedStart+2*86400000,requestedEnd:combinedStart+3*86400000,requestedSnapshot:'fixture-snapshot'});
  const combinedArgs={token:process.env.ADMIN_TOKEN,bookingId:combinedBooking._id,id:combinedRequest._id,note:'Approved after checking the requested dates and availability.'};
  let combinedApplyAttempts=0, failCombinedApply=true, stagedDateStatus;
  const combinedCtx={
    runMutation:async(ref,args)=>{
      if(ref==='rentalRequests.review')return requests.review.handler(ctx,args);
      if(ref==='rentalOperations.reschedule'){
        combinedApplyAttempts++;
        assert.equal(args.expectedSnapshot,combinedRequest.requestedSnapshot,'Approve-and-apply carries the renter-approved snapshot on every attempt');
        if(failCombinedApply){failCombinedApply=false;throw Error('fixture availability interruption');}
        if (stagedDateStatus) return { status: stagedDateStatus, operationId: "fixture-date-change" };
        await db.patch(combinedBooking._id,{lineItems:combinedBooking.lineItems.map(line=>({...line,start:args.start,end:args.start+86400000}))});
        await db.patch(combinedRequest._id,{execution:{operation:'reschedule',status:'applied',startedAt:Date.now(),appliedAt:Date.now(),detail:'Dates and rental calendar updated.'}});
        return{ok:true};
      }
      throw Error(`Unexpected mutation ${ref}`);
    },
    runQuery:async(ref,args)=>{
      if(ref==='rentalRequests.approvedExecutionContext'){
        assert.deepEqual(Object.keys(args).sort(), ['bookingId', 'id', 'token'], 'Every execution-context query respects its Convex validator');
        return requests.approvedExecutionContext.handler(ctx,args);
      }
      throw Error(`Unexpected query ${ref}`);
    },
  };
  const combinedOriginalStart=combinedBooking.lineItems[0].start;
  await assert.rejects(requests.approveAndApply.handler(combinedCtx,combinedArgs),/fixture availability interruption/,'If apply fails, the explicit approval remains saved for recovery');
  assert.equal(combinedRequest.status,'approved');assert.equal(combinedRequest.execution,undefined);assert.equal(combinedBooking.lineItems[0].start,combinedOriginalStart,'Failed availability application leaves the booking untouched');
  assert.equal(tables.get('messages').filter(message=>message.bookingId===combinedBooking._id).length,1,'Approval is communicated once even when apply needs recovery');
  for (const [stockStatus, approvalStatus] of [["pending", "processing"], ["needs_review", "needs_review"]]) {
    stagedDateStatus = stockStatus;
    const stagedResult = await requests.approveAndApply.handler(combinedCtx, combinedArgs);
    assert.equal(stagedResult.status, approvalStatus);
    assert.equal(combinedBooking.lineItems[0].start, combinedOriginalStart, "A pending or reviewed stock check cannot confirm the new dates");
  }
  stagedDateStatus = undefined;
  const combinedResult=await requests.approveAndApply.handler(combinedCtx,combinedArgs);
  assert.deepEqual(combinedResult,{status:'applied',detail:'Dates and rental calendar updated.'});
  assert.equal(combinedBooking.lineItems[0].start,combinedRequest.requestedStart);
  assert.equal(combinedRequest.execution.status,'applied');
  await requests.approveAndApply.handler(combinedCtx,combinedArgs);
  assert.equal(combinedApplyAttempts,4,'The status checks leave the booking unchanged, and replay returns the saved applied receipt');
  assert.equal(tables.get('messages').filter(message=>message.bookingId===combinedBooking._id).length,1,'Approval retry never duplicates the renter reply');

  const failedApplyOwner=put('accounts',{email:'failed-apply-request@example.invalid'});
  put('sessions',{token:'failed-apply-request-session',accountId:failedApplyOwner._id,expiresAt:Date.now()+600000});
  const failedApplyBooking=put('bookings',{accountId:failedApplyOwner._id,guestEmail:failedApplyOwner.email,status:'confirmed',...diditApproval,stripePaymentIntentId:'pi_stale_request',lineItems:[{listingId:'stale-camera',title:'Camera kit',start:combinedStart,end:combinedStart+86400000,qty:1}],total:65});
  const failedApplyRequest=put('rental_change_requests',{bookingId:failedApplyBooking._id,accountId:failedApplyOwner._id,kind:'dates',detail:'Move the rental to the requested date.',requestId:'stale-date-request-0001',createdAt:Date.now(),messageId:'stale-date-message',status:'pending',requestedStart:combinedStart+2*86400000,requestedEnd:combinedStart+3*86400000,requestedSnapshot:'fixture-snapshot'});
  const failedApplyArgs={token:process.env.ADMIN_TOKEN,bookingId:failedApplyBooking._id,id:failedApplyRequest._id,note:'Approve the requested dates if stock remains available.'};
  const staleCtx={
    runMutation:async(ref,args)=>{
      if(ref==='rentalRequests.review')return requests.review.handler(ctx,args);
      if(ref==='rentalOperations.reschedule')throw Error('fixture stale inventory conflict');
      throw Error(`Unexpected mutation ${ref}`);
    },
    runQuery:async(ref,args)=>{
      if(ref==='rentalRequests.approvedExecutionContext')return requests.approvedExecutionContext.handler(ctx,args);
      throw Error(`Unexpected query ${ref}`);
    },
  };
  const staleOriginalStart=failedApplyBooking.lineItems[0].start;
  await assert.rejects(requests.approveAndApply.handler(staleCtx,failedApplyArgs),/fixture stale inventory conflict/,'A stale availability failure remains recoverable without applying the proposed dates');
  assert.equal(failedApplyRequest.status,'approved');assert.equal(failedApplyRequest.execution,undefined);assert.equal(failedApplyBooking.lineItems[0].start,staleOriginalStart);
  const declineFailedApply = {token:process.env.ADMIN_TOKEN,bookingId:failedApplyBooking._id,id:failedApplyRequest._id,decision:'declined',note:'Availability changed; please send a fresh date request.'};
  const beforeDecline = tables.get('messages').length;
  await assert.rejects(requests.review.handler(ctx,declineFailedApply),/already been reviewed/,'A stale pending decline cannot close a newly approved request');
  assert.equal(failedApplyRequest.status,'approved');
  assert.equal(tables.get('messages').length,beforeDecline);
  const explicitClose = {...declineFailedApply,closeApproved:true};
  await requests.review.handler(ctx,explicitClose);
  assert.equal(failedApplyRequest.status,'declined','An admin can close an approved request that never acquired an execution receipt');
  assert.equal(tables.get('messages').at(-1).meta.requestKind,'dates');assert.equal(tables.get('messages').at(-1).meta.outcome,'closed','The system message distinguishes a closed stale approval from an ordinary decline');
  await requests.review.handler(ctx,explicitClose);
  assert.equal(tables.get('messages').length,beforeDecline+1,'Retrying the exact close only confirms the original chat update');
  assert.match(tables.get('messages').at(-1).text,/previously approved date-change request.*No change will be applied from this request/,'Renter receives a clear update without claiming any payment was refunded');
  assert.equal((await requests.context.handler(ctx,{token:'failed-apply-request-session',bookingId:failedApplyBooking._id})).locked,false,'Closing a failed request releases the renter change blocker');
  await requests.submit.handler(ctx,{token:'failed-apply-request-session',bookingId:failedApplyBooking._id,requestId:'stale-date-request-0002',kind:'dates',detail:'Please move the rental to another available date.',proposedStart:combinedStart+4*86400000,displayedDatePreview:{end:combinedStart+5*86400000,snapshot:'fixture-snapshot'}});
  const freshRequest = tables.get('rental_change_requests').find(row=>row.requestId==='stale-date-request-0002');
  assert.equal(freshRequest.status,'pending','A fresh request can follow closure of the stale approval');
  await assert.rejects(requests.review.handler(ctx,{...explicitClose,id:freshRequest._id}),/no longer an open approval/,'A close action cannot decline an ordinary pending request');
  await assert.rejects(requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:failedApplyBooking._id,id:failedApplyRequest._id,decision:'approved',note:'Retry the previously closed date request.'}),/already been reviewed/,'A closed request cannot be reopened by replaying approval');

  const inFlightCancel=put('rental_change_requests',{bookingId:failedApplyBooking._id,accountId:failedApplyOwner._id,kind:'cancel',detail:'Cancel this rental under the accepted terms.',requestId:'in-flight-cancel-0001',createdAt:Date.now(),messageId:'in-flight-cancel-message',status:'approved',execution:{operation:'cancellation',operationKey:'cancellation:fixture',status:'processing',startedAt:Date.now()}});
  await assert.rejects(requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:failedApplyBooking._id,id:inFlightCancel._id,decision:'declined',note:'Close this request before settlement.'}),/already been reviewed/,'A cancellation already in settlement cannot be declined or closed');
  const linkedCancelOwner=put('accounts',{email:'linked-cancellation@example.invalid'});
  const linkedCancelBooking=put('bookings',{accountId:linkedCancelOwner._id,guestEmail:linkedCancelOwner.email,status:'confirmed',...diditApproval,lineItems:[{listingId:'linked-cancel-camera',title:'Camera kit',start:combinedStart,end:combinedStart+86400000,qty:1}],total:65});
  const linkedCancel=put('rental_change_requests',{bookingId:linkedCancelBooking._id,accountId:linkedCancelOwner._id,kind:'cancel',detail:'Cancel under accepted terms.',requestId:'linked-cancel-request-0001',createdAt:Date.now(),messageId:'linked-cancel-message',status:'approved'});
  await db.patch(linkedCancelBooking._id,{cancellationDecision:{kind:'full_refund',createdAt:Date.now(),changeRequestId:linkedCancel._id}});
  await assert.rejects(requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:linkedCancelBooking._id,id:linkedCancel._id,decision:'declined',note:'Close this request before settlement.',closeApproved:true}),/Cancellation processing has already started/,'A cancellation linked to settlement cannot be closed even if its execution receipt is missing');

  const pendingCancelOwner=put('accounts',{email:'approve-cancel-processing@example.invalid'});
  const pendingCancelBooking=put('bookings',{accountId:pendingCancelOwner._id,guestEmail:pendingCancelOwner.email,status:'confirmed',...diditApproval,lineItems:[{listingId:'cancel-camera',title:'Camera kit',start:combinedStart,end:combinedStart+86400000,qty:1}],pickupTime:'10:00',total:65,agreementDocs:[{kind:'cancellation',version:'2026-11-v22'}]});
  const pendingCancel=put('rental_change_requests',{bookingId:pendingCancelBooking._id,accountId:pendingCancelOwner._id,kind:'cancel',detail:'Cancel under the accepted terms.',requestId:'combined-cancel-request-0001',createdAt:Date.now(),messageId:'combined-cancel-message',status:'pending',cancellationKindAtRequest:'full_refund',cancellationTermsVersion:'2026-11-v22',cancellationChoice:'credit'});
  let cancelProviderCalls=0;
  const cancelCtx={...combinedCtx,runAction:async(ref,args)=>{
    assert.equal(ref,'checkout.cancelByAdmin');cancelProviderCalls++;assert.equal(args.changeRequestId,pendingCancel._id);assert.equal(args.expectedCancellationKind,'full_refund');assert.equal(args.customerChoice,'credit');
    const pendingError=Error('settlement pending');pendingError.data={code:'CANCELLATION_PENDING'};throw pendingError;
  }};
  const cancellationResult=await requests.approveAndApply.handler(cancelCtx,{token:process.env.ADMIN_TOKEN,bookingId:pendingCancelBooking._id,id:pendingCancel._id,note:'Approved under the renter’s saved cancellation choice.'});
  assert.equal(cancellationResult.status,'processing','Provider settlement remains processing, not a false completion');
  assert.match(cancellationResult.detail,/check Stripe for any required approval/i,'An approval gate is surfaced rather than presumed automatic');
  assert.doesNotMatch(cancellationResult.detail,/approval will finish automatically/i);
  assert.equal(cancelProviderCalls,1);assert.equal(pendingCancel.status,'approved');assert.equal(pendingCancelBooking.status,'confirmed','The booking remains reserved until settlement completes');
  console.log('PASS actual request handlers: owner/account/expiry boundaries, bounded history, renter decision chat+notifications, idempotent approve-and-apply recovery, cancellation settlement processing, immutable decisions and stale lifecycle fences. Controlled database; no real provider dispatch.');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(restoreStockAuthorityEnv);
