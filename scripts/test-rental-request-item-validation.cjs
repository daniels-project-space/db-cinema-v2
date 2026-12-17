const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const requests = load('convex/rentalRequests.ts');

(async () => {
  const account = put('accounts', { email: 'item-validation@example.invalid' });
  put('sessions', { token: 'item-validation-session', accountId: account._id, expiresAt: Date.now() + 60000 });
  const verifiedAt = Date.now() - 1000;
  const camera = put('listings', { title: 'Camera', reviewedImageUrls: ['/images/reviewed-camera.webp'], sourceImages: ['/images/old-camera.webp'] });
  const booking = put('bookings', {
    accountId: account._id, status: 'confirmed', paidConfirmedAt: verifiedAt,
    verificationProvider: 'didit', idVerifyStatus: 'verified', idVerificationSource: 'didit',
    idVerifiedAt: verifiedAt, verificationExpiresAt: verifiedAt + 90 * 86400000,
    verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' },
    pickupTime: '10:00',
    lineItems: [{ listingId: camera._id, title: 'Camera', qty: 1, start: Math.floor(Date.now() / 86400000) * 86400000 + 86400000, end: Math.floor(Date.now() / 86400000) * 86400000 + 2 * 86400000, lineTotal: 50 }], total: 50,
  });
  const ctx = { db, scheduler: { runAfter: async () => {} } };
  const key = line => JSON.stringify([line.listingId, line.title, line.qty, line.start, line.end, line.lineTotal, line.dailyRate ?? null, line.pickupTime ?? null, line.returnTime ?? null]);
  const snapshotKey = line => line.physicalAllocation === undefined && line.lineInstanceId === undefined ? key(line) : JSON.stringify([key(line), line.physicalAllocation ?? null, line.lineInstanceId ?? null]);
  const alternativeBooking = put('bookings', { ...booking, _id: undefined });
  const alternative = put('listings', { active: true, title: 'Alternative camera' });
  const source = put('messages', { accountId: account._id, bookingId: alternativeBooking._id, sender: 'bot', text: 'A suggestion', at: Date.now(), meta: { catalogueItems: [{ listingId: alternative._id }] } });
  const alternativeArgs = { token: 'item-validation-session', bookingId: alternativeBooking._id, requestId: 'alternative-choice-request-0001', kind: 'items', detail: 'Please consider the suggested camera.', itemLineIndexes: [0], expectedItemKeys: [key(alternativeBooking.lineItems[0])], requestedAlternativeListingId: alternative._id, requestedAlternativeMessageId: source._id };
  await assert.rejects(requests.submit.handler(ctx, { ...alternativeArgs, requestedAlternativeMessageId: undefined }), /Choose an alternative/);
  await assert.rejects(requests.submit.handler(ctx, { ...alternativeArgs, requestedAlternativeListingId: 'other-listing' }), /no longer available/);
  source.accountId = 'foreign-account';
  await assert.rejects(requests.submit.handler(ctx, alternativeArgs), /no longer available/, 'Another customer’s bot message cannot authorize a suggestion');
  source.accountId = account._id;
  alternative.active = false;
  await assert.rejects(requests.submit.handler(ctx, alternativeArgs), /no longer available/, 'Inactive listings cannot be selected from old cards');
  alternative.active = true;
  const alternativeReceipt = await requests.submit.handler(ctx, alternativeArgs);
  const storedChoice = tables.get('rental_change_requests').find(row => row.requestId === alternativeArgs.requestId);
  assert.equal(storedChoice.requestedAlternativeListingId, alternative._id);
  assert.equal(storedChoice.requestedAlternativeMessageId, source._id);
  const ownerPage = await requests.list.handler(ctx, { token: process.env.ADMIN_TOKEN = 'item-validation-admin', bookingId: alternativeBooking._id, admin: true, paginationOpts: { numItems: 20, cursor: null } });
  assert.deepEqual(ownerPage.page[0].requestedAlternative, { id: alternative._id, title: 'Alternative camera' });
  assert.deepEqual(ownerPage.page[0].itemChangeItems, [{lineIndex: 0, title: 'Camera', qty: 1, imageSources: ['/images/reviewed-camera.webp']}]);
  const renterPage = await requests.list.handler(ctx, { token: alternativeArgs.token, bookingId: alternativeBooking._id, paginationOpts: { numItems: 20, cursor: null } });
  assert.deepEqual(renterPage.page[0].itemChangeItems, ownerPage.page[0].itemChangeItems);
  assert.deepEqual(await requests.submit.handler(ctx, alternativeArgs), alternativeReceipt);
  await assert.rejects(requests.submit.handler(ctx, { ...alternativeArgs, requestedAlternativeListingId: 'other-listing' }), /different change/, 'An idempotent replay cannot alter the requested listing');
  alternative.active = false;
  alternativeBooking.lineItems = [{ ...alternativeBooking.lineItems[0], listingId: alternative._id }];
  const stalePage = await requests.list.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: alternativeBooking._id, admin: true, paginationOpts: { numItems: 20, cursor: null } });
  assert.equal(stalePage.page[0].requestedAlternative, undefined, 'A removed suggestion is not preselected for admin');
  assert.equal(stalePage.page[0].itemSelectionStale, true);
  assert.deepEqual(stalePage.page[0].itemChangeItems[0].imageSources, ['/images/reviewed-camera.webp'], 'A changed booking line cannot replace the requested listing photo');
  await db.delete(alternativeBooking._id);
  for (const row of [...(tables.get('rental_change_requests') ?? []), ...(tables.get('messages') ?? [])]) if (row.bookingId === alternativeBooking._id) await db.delete(row._id);
  const duplicateLine = { ...booking.lineItems[0] };
  const duplicateBooking = put('bookings', { ...booking, _id: undefined, lineItems: [{ ...duplicateLine }, { ...duplicateLine }] });
  const duplicateArgs = { token: 'item-validation-session', bookingId: duplicateBooking._id, requestId: 'duplicate-lines-request-0001', kind: 'items', detail: 'Please change this camera.', itemLineIndexes: [1], expectedItemKeys: [key(duplicateLine)] };
  await assert.rejects(requests.submit.handler(ctx, duplicateArgs), /identical kit lines cannot be distinguished/, 'An indistinguishable duplicate cannot be silently retargeted');
  await assert.rejects(requests.submit.handler(ctx, { ...duplicateArgs, requestId: 'duplicate-handover-0001', kind: 'handover', itemLineIndexes: undefined, handoverKind: 'return', handoverTime: '19:00', handoverLineIndexes: [1] }), /identical kit lines cannot be distinguished/, 'A renter cannot request an ambiguous single-line handover');
  const left = { ...duplicateLine, physicalAllocation: { allocation: 'first' } };
  const right = { ...duplicateLine, physicalAllocation: { allocation: 'second' } };
  duplicateBooking.lineItems = [left, right];
  const digest = await require('node:crypto').webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(snapshotKey(right)));
  const publicKey = `sha256:${Buffer.from(digest).toString('hex')}`;
  const rentalContext = await requests.context.handler(ctx, { token: 'item-validation-session', bookingId: duplicateBooking._id });
  assert.equal(rentalContext.items[1].selectionKey, publicKey, 'The renter receives the exact opaque selection key accepted by submit');
  assert.equal(JSON.stringify(rentalContext).includes('second'), false, 'The selection key does not expose internal allocation data');
  const distinctArgs = { ...duplicateArgs, requestId: 'distinct-physical-request-0001', expectedItemKeys: [publicKey] };
  await assert.rejects(requests.submit.handler(ctx, { ...distinctArgs, expectedItemKeys: [key(right)] }), /booked items changed/, 'Physical allocations are bound to the renter selection');
  const receipt = await requests.submit.handler(ctx, distinctArgs);
  duplicateBooking.lineItems = [right, left];
  const page = await requests.list.handler(ctx, { token: process.env.ADMIN_TOKEN = 'item-validation-admin', bookingId: duplicateBooking._id, admin: true, paginationOpts: { numItems: 20, cursor: null } });
  assert.deepEqual(page.page[0].currentLineIndexes, [0], 'A distinct physical allocation follows its own line after reordering');
  assert.deepEqual(await requests.submit.handler(ctx, distinctArgs), receipt, 'Replaying the original request returns its receipt after a reorder');
  duplicateBooking.lineItems[0] = { ...right, physicalAllocation: { allocation: 'changed' } };
  const changedPage = await requests.list.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: duplicateBooking._id, admin: true, paginationOpts: { numItems: 20, cursor: null } });
  assert.equal(changedPage.page[0].itemSelectionStale, true, 'Changed physical allocation cannot retarget an existing request');
  duplicateBooking.lineItems = [{ ...duplicateLine }, { ...duplicateLine }];
  const legacyDuplicate = put('rental_change_requests', { requestId: 'legacy-duplicate-0001', bookingId: duplicateBooking._id, accountId: account._id, kind: 'items', status: 'pending', detail: 'Please change this camera.', createdAt: Date.now() + 1, requestedItems: { lineIndexes: [1], selections: [{ originalIndex: 1, ...duplicateLine }] } });
  const legacyPage = await requests.list.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: duplicateBooking._id, admin: true, paginationOpts: { numItems: 20, cursor: null } });
  assert.equal(legacyPage.page.find(row => row._id === legacyDuplicate._id).itemSelectionStale, true, 'An ambiguous legacy selection requires a fresh request rather than selecting the first duplicate');
  await assert.rejects(requests.review.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: duplicateBooking._id, id: legacyDuplicate._id, decision: 'approved', note: 'Approved for quotation' }), /selected items have changed/, 'An ambiguous legacy selection cannot be approved');
  await db.delete(duplicateBooking._id);
  for (const row of [...(tables.get('rental_change_requests') ?? []), ...(tables.get('messages') ?? [])]) if (row.bookingId === duplicateBooking._id) await db.delete(row._id);
  for (const [caseNumber, itemLineIndexes] of [[-1], [1], [0.5], [0, 0], []].entries()) {
    await assert.rejects(requests.submit.handler(ctx, {
      token: 'item-validation-session', bookingId: booking._id, requestId: `invalid-item-index-${caseNumber}-0001`,
      kind: 'items', detail: 'Please change this camera.', itemLineIndexes,
    }), /Choose one or more items from this rental/);
    assert.equal((tables.get('rental_change_requests') ?? []).length, 0);
    assert.equal((tables.get('messages') ?? []).length, 0);
  }
  const args = { token: 'item-validation-session', bookingId: booking._id, requestId: 'item-replay-request-0001',
    kind: 'items', detail: 'Please change this camera.', itemLineIndexes: [0], expectedItemKeys: [key(booking.lineItems[0])] };
  const handover = { token: args.token, bookingId: booking._id, requestId: 'handover-snapshot-request-0001', kind: 'handover', detail: 'Please move the return time.', handoverKind: 'return', handoverTime: '19:00', handoverLineIndexes: [0], expectedItemKeys: [key(booking.lineItems[0])] };
  await assert.rejects(requests.submit.handler(ctx, { ...handover, expectedItemKeys: undefined }), /booked items changed/, 'An old client cannot send an unbound handover');
  booking.lineItems[0].title = 'Replacement camera';
  await assert.rejects(requests.submit.handler(ctx, handover), /booked items changed/, 'A stale handover cannot select a replacement item');
  booking.lineItems[0].title = 'Camera';
  booking.returnTime = '19:00';
  await assert.rejects(requests.submit.handler(ctx, handover), /Choose a new time/, 'Inherited booking return time cannot create a no-op request');
  await assert.rejects(requests.submit.handler(ctx, { ...handover, requestId: 'handover-inherited-pickup-0001', handoverKind: 'pickup', handoverTime: '10:00' }), /Choose a new time/, 'Inherited booking pickup time cannot create a no-op request');
  booking.lineItems[0].returnTime = '18:00';
  await assert.rejects(requests.submit.handler(ctx, { ...handover, handoverTime: '18:00', expectedItemKeys: [key(booking.lineItems[0])] }), /Choose a new time/, 'An explicit per-item time overrides the booking default');
  delete booking.lineItems[0].returnTime;
  assert.equal((tables.get('rental_change_requests') ?? []).length, 0);
  assert.equal((tables.get('messages') ?? []).length, 0);
  await assert.rejects(requests.submit.handler(ctx, { ...args, expectedItemKeys: undefined }), /booked items changed/, 'An old client cannot send an unbound new request');
  assert.equal((tables.get('rental_change_requests') ?? []).length, 0);
  assert.equal((tables.get('messages') ?? []).length, 0);
  booking.lineItems[0].title = 'Replacement camera';
  await assert.rejects(requests.submit.handler(ctx, args), /booked items changed/, 'A stale selection cannot request a different item');
  assert.equal((tables.get('messages') ?? []).length, 0);
  booking.lineItems[0].title = 'Camera';
  booking.lineItems[0].title = 'Camera | tags: cinema, internal';
  args.expectedItemKeys = [key(booking.lineItems[0])];
  const first = await requests.submit.handler(ctx, args);
  const sentMessage = await db.get(first.messageId);
  assert.match(sentMessage.text, /Selected items: 1× Camera \(/);
  assert.doesNotMatch(sentMessage.text, /tags: cinema, internal/i, 'Customer chat hides internal listing search tags');
  assert.match(booking.lineItems[0].title, /tags: cinema, internal/, 'Selection and booking keep the original title');
  const messageCount = (tables.get('messages') ?? []).length;
  booking.lineItems = [];
  booking.status = 'returned';
  assert.deepEqual(await requests.submit.handler(ctx, args), first, 'A retry returns the original receipt after the rental or kit changes');
  assert.equal((tables.get('messages') ?? []).length, messageCount, 'A retry cannot post a duplicate message');
  await assert.rejects(requests.submit.handler(ctx, { ...args, itemLineIndexes: [1] }), /different change/, 'A reused key cannot change the selection');
  await assert.rejects(requests.submit.handler(ctx, { ...args, detail: 'Please change something else.' }), /different change/, 'A reused key cannot change the request');
  await assert.rejects(requests.submit.handler(ctx, { ...args, expectedItemKeys: ['different'] }), /different change/, 'A retry cannot change the snapshot');
  const other = put('accounts', { email: 'other@example.invalid' });
  put('sessions', { token: 'other-session', accountId: other._id, expiresAt: Date.now() + 60000 });
  await assert.rejects(requests.submit.handler(ctx, { ...args, token: 'other-session' }), /not found|access|rental/i, 'A different account cannot replay a request');
  const legacy = put('rental_change_requests', { requestId: 'legacy-item-request-0001', accountId: account._id, bookingId: booking._id, kind: 'items', detail: 'Please change this camera.', messageId: 'legacy-message', requestedItems: { lineIndexes: [0] } });
  const legacyArgs = { ...args, requestId: legacy.requestId, expectedItemKeys: undefined };
  assert.deepEqual(await requests.submit.handler(ctx, legacyArgs), { ok: true, messageId: 'legacy-message' }, 'Legacy requests can still be replayed without a new snapshot');
  const handoverBooking = put('bookings', { ...duplicateBooking, _id: 'tagged-handover-booking', lineItems: [{ ...duplicateLine, title: 'Camera | tags: cinema, internal' }] });
  ctx.runQuery = async (_reference, query) => ({ ok: true, controlsSnapshot: 'synthetic-handover-snapshot', lineIndexes: query.lineIndexes, kind: query.kind, time: query.time });
  const handoverReceipt = await requests.submit.handler(ctx, { ...handover, bookingId: handoverBooking._id, requestId: 'tagged-handover-request-0001', expectedItemKeys: [key(handoverBooking.lineItems[0])], displayedHandoverSnapshot:'synthetic-handover-snapshot' });
  const handoverMessage = await db.get(handoverReceipt.messageId);
  assert.match(handoverMessage.text, /for 1× Camera\./);
  assert.doesNotMatch(handoverMessage.text, /tags: cinema, internal/i, 'Handover chat hides internal listing search tags');
  assert.match(handoverBooking.lineItems[0].title, /tags: cinema, internal/, 'Handover keeps the original booking title');
  console.log('Rental item request validation passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
