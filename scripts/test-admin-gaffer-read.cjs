const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, db, put, setMock, tables } = require('./lib/rentalTestHarness.cjs');
let providerCalls = 0, prompt, systemPrompt, providerHook = async () => {}, checkoutEvidenceHook = async () => {};
setMock('@openrouter/ai-sdk-provider', { createOpenRouter: () => () => ({}) });
setMock('ai', { generateObject: async options => { providerCalls++; prompt = options.prompt; systemPrompt = options.system; await providerHook(); return { object: { answer: 'The address check is waiting.' } }; } });
const { answer } = load('convex/adminGaffer.ts');
const { adminRentalDocumentAvailability } = load('convex/bookings.ts');
const { setStarred, setStarredFromRental, addNote, setEncoreLevel } = load('convex/accountAdmin.ts');
const { ownerDraftContext } = load('convex/rentalChat.ts');
const { selectedRentalRequests, selectedChatReminder } = load('convex/adminGafferRequests.ts');
const { checkoutEvidence, selectedRentalCash, selectedRentalRefundCapacity, selectedPriceProposal, selectedEquipmentProposal, selectedDeliveryPayment, selectedExtensionPayment, selectedAdditionPayment } = load('convex/adminGafferPayment.ts');
const { selectedRentalArchive } = load('convex/adminGafferArchive.ts');
const { selectedAdminStatus: selectedReviewInvitation } = load('convex/reviewInvitations.ts');
const { accountRentalHistory } = load('convex/adminGafferHistory.ts');
const { recheck, encoreAction, starAction, customerContact, creditAction, deliveryAction, selectedRentalItems, selectedHandoverStatus, findCustomerByEmail, findCustomerByBookingId } = load('convex/adminGafferScope.ts');
const { lookup: adminGafferDirectoryLookup } = load('convex/adminGafferDirectory.ts');
const { grantAdmin } = load('convex/accountCredits.ts');
const { previewAdditionalPayment, propose: proposePrice } = load('convex/rentalPriceState.ts');
const { DIDIT_ADDRESS_EXPIRED } = load('shared/diditFailureReason.ts');
const deliveryQuoteMath = load('shared/rentalDeliveryQuote.ts');
const { findAccountControls, findSuggestedAccountControls } = load('src/components/admin/accountControlSearch.ts');
assert.match(fs.readFileSync('convex/schema.ts', 'utf8'), /rental_chat_reminders:\s*defineTable\([^\n]+\.index\("by_booking",\["bookingId"\]\)/, 'Reminder history uses a booking index ordered by creation time');
assert.match(fs.readFileSync('convex/adminGafferRequests.ts', 'utf8'), /query\("rental_chat_reminders"\)\.withIndex\("by_booking",[^\n]+\.order\("desc"\)\.take\(LIMIT \+ 1\)/, 'The bounded reminder query selects the newest records using that index');
const oldToken = process.env.ADMIN_TOKEN, oldKey = process.env.OPENROUTER_API_KEY, oldSessionFlag = process.env.ADMIN_SESSION_CUSTOMER_READ_V2, oldBillingFlag = process.env.ADMIN_SESSION_BILLING_PORTAL_V2;
process.env.ADMIN_TOKEN = 'admin-fixture'; process.env.OPENROUTER_API_KEY = 'provider-fixture';
const account = put('accounts', { email: 'first@example.invalid' });
const other = put('accounts', { email: 'other@example.invalid' });
const booking = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'confirmed', total: 120, currency: 'gbp', checkoutPaidAt: 123456, checkoutExpectedAmountPence: 12000, checkoutPaymentAmountPence: 12000, checkoutPaymentCurrency: 'gbp', checkoutPaymentStatus: 'paid', stripePaymentIntentId: 'pi_PRIVATE' });
put('verification_archives', { bookingId: booking._id, accountId: account._id, source: 'didit', status: 'complete', createdAt: 20, completedAt: 30, readVerifiedAt: 40, email:'PRIVATE_ARCHIVE_EMAIL', sessionId:'PRIVATE_ARCHIVE_SESSION', error:'PRIVATE_ARCHIVE_ERROR' });
put('verification_archives', { bookingId: 'other-booking', accountId: other._id, source: 'didit', status: 'attention', createdAt: 21, sessionId:'FOREIGN_ARCHIVE_SESSION' });
put('rental_change_requests', { accountId: account._id, bookingId: booking._id, kind: 'cancel', status: 'pending', cancellationChoice: 'credit', detail: 'PRIVATE REQUEST NOTE' });
put('rental_change_requests', { accountId: other._id, bookingId: booking._id, kind: 'refund', status: 'pending', detail: 'FOREIGN PRIVATE NOTE' });
put('rental_change_requests', { accountId: account._id, bookingId: booking._id, kind: 'dates', status: 'declined', detail: 'DECLINED' });
put('booking_change_requests', { accountId: account._id, bookingId: booking._id, type: 'extend', status: 'awaiting_payment', requestedEnd: 1735934400000, extraDays: 2, requestedReturnTime: '20:00' });
put('rental_damage_cases', { bookingId: booking._id, accountId: account._id, caseType: 'damage', status: 'open', openedAt: 123, details: 'PRIVATE DAMAGE NARRATIVE' });
put('rental_damage_cases', { bookingId: 'other-booking', accountId: other._id, caseType: 'theft', status: 'open', openedAt: 124, details: 'FOREIGN CASE' });
put('rental_email_deliveries', { bookingId: booking._id, kind: 'verification', state: 'sent', verificationStatus: 'verified', sentAt: 456, providerDeliveryStatus: 'delivered', recipientEmail: 'private@example.invalid', providerMessageId: 'private-provider-id' });
put('rental_email_deliveries', { bookingId: 'other-booking', kind: 'verification', state: 'failed', recipientEmail: 'foreign@example.invalid' });
put('rental_email_deliveries', { bookingId: booking._id, kind: 'receipt', state: 'sent', sentAt: 457, providerDeliveryStatus: 'delivered', recipientEmail: 'PRIVATE_RECEIPT_RECIPIENT', providerMessageId: 'PRIVATE_RECEIPT_PROVIDER_ID' });
const pickupDelivery = put('rental_email_deliveries', { bookingId: booking._id, kind: 'pickup_reminder', state: 'sent', sentAt: 457, providerDeliveryStatus: 'accepted', recipientEmail: account.email, providerMessageId: 'PRIVATE_PICKUP_PROVIDER_ID' });
put('rental_email_deliveries', { bookingId: booking._id, kind: 'time_change', state: 'failed', recipientEmail: 'PRIVATE_CHANGE_RECIPIENT' });
put('rental_email_deliveries', { bookingId: booking._id, kind: 'refund_invoice', state: 'pending', recipientEmail: 'PRIVATE_REFUND_INVOICE_RECIPIENT' });
put('rental_email_deliveries', { bookingId: booking._id, kind: 'verification_reminder', state: 'sent', sentAt: 458, recipientEmail: 'PRIVATE_REMINDER_RECIPIENT' });
put('rental_email_deliveries', { bookingId: 'other-booking', kind: 'cancellation', state: 'sent', recipientEmail: 'FOREIGN_EMAIL_RECIPIENT' });
put('rental_chat_reminders', { bookingId: booking._id, kind: 'pickup', state: 'sent', dueAt: 111, finishedAt: 112, key: 'PRIVATE_REMINDER_KEY', messageId: 'PRIVATE_MESSAGE_ID' });
put('rental_chat_reminders', { bookingId: booking._id, kind: 'return', state: 'scheduled', dueAt: 222, key: 'PRIVATE_RETURN_KEY' });
put('rental_chat_reminders', { bookingId: 'other-booking', kind: 'halfway', state: 'failed', dueAt: 333, key: 'FOREIGN_REMINDER_KEY' });
put('rental_chat_reminder_plans', { bookingId: booking._id, state: 'done', attempts: 1, recoverAt: 1 });
put('rental_refunds', { bookingId: booking._id, status: 'pending', amountPence: 2000, updatedAt: 789, reason: 'PRIVATE REFUND REASON', stripeRefundId: 're_PRIVATE' });
put('rental_refunds', { bookingId: 'other-booking', status: 'succeeded', amountPence: 9900, updatedAt: 790 });
put('rental_security_charges', { bookingId: booking._id, accountId: account._id, kind: 'late', amountPence: 5000, state: 'requires_action', noticeAt: 700, attemptedAt: 710, updatedAt: 720, customerId: 'PRIVATE_CARD_CUSTOMER', paymentMethodId: 'PRIVATE_PAYMENT_METHOD', reason: 'PRIVATE_CLAIM_REASON' });
put('rental_security_charges', { bookingId: 'other-booking', accountId: other._id, kind: 'damage', amountPence: 9900, state: 'paid', updatedAt: 721 });
put('rental_credit_reservations', { bookingId: booking._id, accountId: account._id, operationType: 'addition', operationId: 'PRIVATE_OPERATION_ID', state: 'reserved', amountPence: 600, createdAt: 500, updatedAt: 510, expiresAt: 900, allocations: [{creditId: 'PRIVATE_CREDIT_ID', amountPence: 600, kind: 'refund'}] });
put('rental_credit_reservations', { bookingId: 'other-booking', accountId: other._id, operationType: 'extension', state: 'consumed', amountPence: 9900, updatedAt: 511 });
put('messages', { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'Can I extend? https://example.invalid/private email me at renter@example.invalid', at: 100 });
put('messages', { accountId: other._id, bookingId: booking._id, sender: 'renter', text: 'FOREIGN CHAT CONTENT', at: 101 });
put('messages', { accountId: account._id, bookingId: 'other-booking', sender: 'owner', text: 'OTHER BOOKING CONTENT', at: 102 });
let contextReads = 0;
const context = { db };
const ctx = { runQuery: async (ref, args) => {
  if (ref === 'rentalChat.ownerDraftContext') return ownerDraftContext.handler(context, args);
  if (ref === 'chat._gafferContext') {
    contextReads++;
    assert.equal(args.accountId, account._id); assert.equal(args.focusBookingId, booking._id);
    return { booking: { status: 'confirmed', verification: { checks: { address: 'waiting' } }, lineItemsComplete: true, items: [{ index: 0, title: 'Camera', qty: 1 }] },
      email: 'private@example.invalid', messages: [{ text: 'PRIVATE CHAT MESSAGE' }], location: 'PRIVATE PICKUP ADDRESS',
      membership: { active: false }, accountCredit: { available: 0 } };
  }
  if (ref === 'adminGafferRequests.selectedRentalRequests') return selectedRentalRequests.handler(context, args);
  if (ref === 'adminGafferRequests.selectedChatReminder') return selectedChatReminder.handler(context, args);
  if (ref === 'adminGafferPayment.checkoutEvidence') { const result = await checkoutEvidence.handler(context, args); await checkoutEvidenceHook(); return result; }
  if (ref === 'adminGafferPayment.selectedRentalRefundCapacity') return selectedRentalRefundCapacity.handler(context, args);
  if (ref === 'adminGafferPayment.selectedRentalCash') return selectedRentalCash.handler(context, args);
  if (ref === 'adminGafferPayment.selectedPriceProposal') return selectedPriceProposal.handler(context, args);
  if (ref === 'rentalPriceState.previewAdditionalPayment') return previewAdditionalPayment.handler(context, args);
  if (ref === 'adminGafferPayment.selectedEquipmentProposal') return selectedEquipmentProposal.handler(context, args);
  if (ref === 'adminGafferPayment.selectedDeliveryPayment') return selectedDeliveryPayment.handler(context, args);
  if (ref === 'adminGafferPayment.selectedExtensionPayment') return selectedExtensionPayment.handler(context, args);
  if (ref === 'adminGafferPayment.selectedAdditionPayment') return selectedAdditionPayment.handler(context, args);
  if (ref === 'reviewInvitations.selectedAdminStatus') return selectedReviewInvitation.handler(context, args);
  if (ref === 'adminGafferArchive.selectedRentalArchive') return selectedRentalArchive.handler(context, args);
  if (ref === 'adminGafferHistory.accountRentalHistory') return accountRentalHistory.handler(context, args);
  if (ref === 'adminGafferScope.recheck') return recheck.handler(context, args);
  if (ref === 'adminGafferScope.deliveryAction') return deliveryAction.handler(context, args);
  if (ref === 'adminGafferScope.selectedRentalItems') return selectedRentalItems.handler(context, args);
  if (ref === 'adminGafferScope.selectedHandoverStatus') return selectedHandoverStatus.handler(context, args);
  if (ref === 'adminGafferScope.encoreAction') return encoreAction.handler(context, args);
  if (ref === 'adminGafferScope.starAction') return starAction.handler(context, args);
  if (ref === 'adminGafferScope.customerContact') return customerContact.handler(context, args);
  if (ref === 'adminGafferScope.findCustomerByEmail') return findCustomerByEmail.handler(context, args);
  if (ref === 'adminGafferScope.findCustomerByBookingId') return findCustomerByBookingId.handler(context, args);
  if (ref === 'adminGafferDirectory.lookup') return adminGafferDirectoryLookup.handler(context, args);
  if (ref === 'adminGafferScope.creditAction') return creditAction.handler(context, args);
  throw Error(`Unexpected query ${ref}`);
} };
const args = { token: 'admin-fixture', accountId: account._id, bookingId: booking._id, question: 'What is the address verification status?' };
(async () => {
  await assert.rejects(answer.handler(ctx, { ...args, token: 'renter-token' }), /unauthorized/);
  await assert.rejects(answer.handler(ctx, { ...args, accountId: other._id }), /Conversation unavailable/);
  await assert.rejects(answer.handler(ctx, { ...args, question: '  ' }), /Ask a question/);
  assert.equal(contextReads, 0); assert.equal(providerCalls, 0, 'unauthorized or invalid requests never reach private facts or the model');
  const chatReminderBooking = put('bookings', { accountId: account._id, status: 'confirmed' });
  const chatReminderArgs = { token: args.token, accountId: args.accountId, bookingId: chatReminderBooking._id };
  const askedInChat = (question, overrides) => answer.handler(ctx, { ...chatReminderArgs, question, ...overrides });
  const pickupChatQuestion = 'Was the pickup reminder sent in this rental chat?';
  const reminderSentAt = Date.UTC(2025, 6, 1, 16, 5);
  const reminderDueAt = reminderSentAt - 1000;
  const reminderMeta = { kind:'rental_chat_reminder', reminderKind:'pickup', reminderKey:'private-exact-key', reminderDueAt };
  const chatPost = put('messages', { accountId: account._id, bookingId: chatReminderBooking._id, sender:'system',
    text:'Private original reminder text', at: reminderSentAt, meta:reminderMeta });
  const sentReminder = put('rental_chat_reminders', { bookingId: chatReminderBooking._id, kind:'pickup',
    state:'sent', dueAt:reminderDueAt, key:'private-exact-key', messageId:chatPost._id });
  put('rental_email_deliveries', { bookingId: chatReminderBooking._id, kind:'pickup_reminder', state:'sent', providerDeliveryStatus:'delivered', recipientEmail:account.email });
  const chatStatus = await askedInChat(pickupChatQuestion);
  assert.match(chatStatus.answer, /posted in this rental’s chat.*17:05 \(London\)/);
  assert.match(chatStatus.answer, /Push delivery and reading are unknown/);
  assert.doesNotMatch(JSON.stringify(chatStatus), /Private original|private-exact-key/);
  assert.match((await askedInChat('Was the pickup reminder email delivered?')).answer, /provider confirmed delivery/i);
  await db.patch(chatPost._id,{ meta:{ ...chatPost.meta, reminderKey:'old-schedule-key' } });
  assert.match((await askedInChat(pickupChatQuestion)).answer, /couldn’t confirm/, 'A post from a different scheduled reminder cannot verify this record');
  await db.patch(chatPost._id,{ meta:reminderMeta });
  await db.patch(chatPost._id,{ accountId:other._id });
  const foreignChat = await askedInChat(pickupChatQuestion);
  assert.match(foreignChat.answer, /couldn’t confirm/);
  assert.match(foreignChat.answer, /Some reminder records could not be verified/);
  assert.doesNotMatch(foreignChat.answer, /17:05|provider confirmed delivery/);
  await db.patch(sentReminder._id,{ state:'scheduled' });
  assert.match((await askedInChat(pickupChatQuestion)).answer, /marked scheduled/);
  const retryReminder = put('rental_chat_reminders', { bookingId: chatReminderBooking._id, kind:'return', state:'failed', dueAt:reminderDueAt, key:'private-return-key' });
  assert.match((await askedInChat('Has the return reminder been posted in the chat?')).answer, /recorded as failed/);
  assert.doesNotMatch((await askedInChat('Was the mid-rental check-in sent in chat?')).answer, /recorded as failed/);
  await assert.rejects(askedInChat(pickupChatQuestion, { token:'renter-token' }), /unauthorized/);
  await assert.rejects(selectedChatReminder.handler(context, { ...chatReminderArgs, accountId:other._id, kind:'pickup' }), /Conversation unavailable/);
  assert.equal((await db.get(sentReminder._id)).state, 'scheduled');
  assert.equal(providerCalls,0,'Reminder status never queries the model or provider');
  await db.delete(retryReminder._id);
  await db.delete(sentReminder._id);
  await db.delete(chatPost._id);
  await db.delete(chatReminderBooking._id);
  const handoverBooking = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'confirmed' });
  const handoverArgs = { token: args.token, accountId: args.accountId, bookingId: handoverBooking._id };
  const pickupStatus = () => answer.handler(ctx, { ...handoverArgs, question: "Was the gear picked up?" });
  const returnStatus = () => answer.handler(ctx, { ...handoverArgs, question: "When was the kit returned?" });
  assert.deepEqual((await pickupStatus()).controlIds, ['record-pickup']);
  assert.match((await returnStatus()).answer, /no return time is recorded/i);
  const pickedUpAt = Date.UTC(2025, 6, 1, 16, 5);
  const actualReturnedAt = Date.UTC(2025, 6, 2, 15, 15);
  await db.patch(handoverBooking._id, { status: 'active', pickedUpAt });
  assert.match((await pickupStatus()).answer, /17:05 \(London\)/);
  await db.patch(handoverBooking._id, { returnDecision: { actualReturnedAt } });
  assert.match((await returnStatus()).answer, /not marked returned/i);
  assert.deepEqual((await returnStatus()).controlIds, ['record-return']);
  await db.patch(handoverBooking._id, {
    status: 'returned', actualReturnedAt, returnedAt: actualReturnedAt + 3600000,
    returnDecision: { returnTimeEstimate: { source: 'scheduled_return', scheduledAt: actualReturnedAt } },
  });
  const estimatedReturn = await returnStatus();
  assert.match(estimatedReturn.answer, /estimated return time.*16:15 \(London\)/i);
  assert.doesNotMatch(estimatedReturn.answer, /17:15/, 'The closure timestamp is not the physical return time');
  assert.deepEqual(estimatedReturn.controlIds, ['invoices']);
  await db.patch(handoverBooking._id, { actualReturnedAt: undefined, returnDecision: undefined });
  assert.match((await returnStatus()).answer, /actual return time was not recorded/i);
  await db.patch(handoverBooking._id, {
    status: 'pending_verification', pickedUpAt: undefined, returnedAt: undefined,
    noHandoverClosureFence: { decisionId: 'private-decision-id' },
  });
  assert.match((await returnStatus()).answer, /still being reconciled/i);
  await db.patch(handoverBooking._id, { status: 'no_handover_closed' });
  assert.match((await returnStatus()).answer, /closed without pickup/i);
  assert.deepEqual((await returnStatus()).controlIds, ['no-handover-closure']);
  await db.patch(handoverBooking._id, { pickedUpAt });
  assert.match((await pickupStatus()).answer, /conflicts with a closure/i);
  assert.doesNotMatch(JSON.stringify(await pickupStatus()), /private-decision-id/);
  await assert.rejects(selectedHandoverStatus.handler(context, { ...handoverArgs, token: 'renter-token' }), /unauthorized/);
  await assert.rejects(selectedHandoverStatus.handler(context, { ...handoverArgs, accountId: other._id }), /Conversation unavailable/);
  assert.equal((await db.get(handoverBooking._id)).status, 'no_handover_closed');
  assert.equal(providerCalls, 0, 'Handover history does not call the model or provider');
  await db.delete(handoverBooking._id);
  const photoListing = put('listings', { title: 'Sony FX3', sourceImages: ['https://cdn.example.invalid/fx3.webp', 'https://cdn.example.invalid/icon.svg'] });
  const itemsBooking = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'confirmed', pickupTime: '10:00', returnTime: '19:00', retiredLineInstanceIds: ['retired-line'], lineItems: [
    { listingId: photoListing._id, lineInstanceId: 'active-line', title: 'Sony FX3 camera', start: Date.UTC(2030, 0, 2), end: Date.UTC(2030, 0, 3), qty: 2, lineTotal: 5000, pickupTime: '09:30', returnTime: '18:30' },
    { listingId: photoListing._id, lineInstanceId: 'retired-line', title: 'Old kit item', start: Date.UTC(2030, 0, 2), end: Date.UTC(2030, 0, 3), qty: 1, lineTotal: 500, pickupTime: '08:00', returnTime: '17:00' },
    { listingId: photoListing._id, lineInstanceId: 'active-null-times', title: 'Sony monitor', start: Date.UTC(2030, 0, 2), end: Date.UTC(2030, 0, 3), qty: 1, lineTotal: 500, pickupTime: null },
    { listingId: photoListing._id, lineInstanceId: 'active-unknown-quantity', title: 'Sony battery', start: Date.UTC(2030, 0, 2), end: Date.UTC(2030, 0, 3), qty: 0, lineTotal: 500 },
  ] });
  const itemScope = { token: 'admin-fixture', accountId: account._id, bookingId: itemsBooking._id };
  const projectedItems = await selectedRentalItems.handler(context, itemScope);
  assert.equal(projectedItems.totalLines, 3, 'Retired swap lines are omitted from the current rental tile');
  assert.equal(projectedItems.items[0].title, 'Sony FX3 camera');
  assert.equal(projectedItems.items[0].qty, 2);
  assert.equal(projectedItems.items[0].pickupTime, '09:30');
  assert.equal(projectedItems.items[0].returnTime, '18:30');
  assert.equal(projectedItems.items[1].pickupTime, null, 'Explicitly unset item times are not replaced with booking-level times');
  assert.equal(projectedItems.items[1].returnTime, '19:00', 'Booking-level time is used only when an item has no override');
  assert.equal(projectedItems.items[2].qty, null, 'An invalid quantity is reported as unknown rather than guessed');
  assert.deepEqual(projectedItems.items[0].imageSources, ['https://cdn.example.invalid/fx3.webp'], 'Only real catalogue photos are returned');
  await assert.rejects(selectedRentalItems.handler(context, { ...itemScope, token: 'renter-token' }), /unauthorized/);
  await assert.rejects(selectedRentalItems.handler(context, { ...itemScope, accountId: other._id }), /Conversation unavailable/);
  const providersBeforeItems = providerCalls;
  for (const question of ['Quote return collection', 'Open the return collection panel', 'Prepare a quote for return collection']) {
    const navigation = await answer.handler(ctx, { ...args, question });
    assert.deepEqual(navigation.controlIds, ['delivery'], 'Return collection opens the existing delivery control');
    assert.equal(navigation.proposedAction, undefined, 'Return collection navigation never prepares an outbound delivery quote');
  }
  assert.equal(providerCalls, providersBeforeItems, 'Return collection navigation is available without the model');
  for (const [question, control] of [
    ['Open the refund form', 'refund'],
    ['Show the change return time control', 'return-time'],
    ['Open the delivery quote panel', 'delivery'],
    ['How do I cancel this booking?', 'cancel'],
    ['Where can I cancel the rental?', 'cancel'],
    ['How do I close this rental without pickup?', 'no-handover-closure'],
    ['Open the no-handover closure panel', 'no-handover-closure'],
    ['Open the pickup stock review panel', 'pickup-stock-review'],
    ['Why is pickup blocked?', 'pickup-stock-review'],
    ['Check stock before collection', 'pickup-stock-review'],
  ]) {
    const navigation = await answer.handler(ctx, { ...args, question });
    assert.deepEqual(navigation.controlIds, [control], 'Explicit admin navigation opens only the requested control');
    assert.equal(navigation.proposedAction, undefined, 'Opening a control does not prepare a write');
  }
  assert.equal(providerCalls, providersBeforeItems, 'Explicit navigation never needs a model call');
  const ambiguousStock = await answer.handler(ctx, { ...args, question: 'Check stock before pickup and cancel this rental' });
  assert.deepEqual(ambiguousStock.controlIds, []);
  assert.equal(ambiguousStock.proposedAction, undefined);
  assert.equal(providerCalls, providersBeforeItems, 'Ambiguous pickup stock and cancellation never runs a different action');
  for (const question of ["Do not close without pickup", "Close without pickup and refund £20", "How do I cancel this booking and send a delivery quote?"]) {
    const navigation = await answer.handler(ctx, { ...args, question });
    assert.deepEqual(navigation.controlIds, [], 'Negated or mixed closure requests do not open a privileged action');
    assert.equal(navigation.proposedAction, undefined);
  }
  assert.equal(providerCalls, providersBeforeItems, 'A mixed closure instruction is handled without consulting the model');

  const cancellationStatus = { ...args, question: 'Has this rental been cancelled?' };
  const awaitingCancellation = await answer.handler(ctx, cancellationStatus);
  assert.match(awaitingCancellation.answer, /cancellation requested.*awaiting review/i);
  const declinedCancellation = put('rental_change_requests', {
    bookingId: booking._id, accountId: account._id, kind: 'cancel', status: 'declined',
  });
  assert.match((await answer.handler(ctx, cancellationStatus)).answer, /latest cancellation request was declined/i);
  await db.delete(declinedCancellation._id);
  const processingCancellation = put('rental_cancellations', {
    bookingId: booking._id, accountId: account._id, status: 'processing', adminReason: 'PRIVATE SETTLEMENT REASON',
  });
  const processingAnswer = await answer.handler(ctx, { ...cancellationStatus, question: 'What is the cancellation status?' });
  assert.match(processingAnswer.answer, /settlement is processing/i);
  assert.doesNotMatch(processingAnswer.answer, /PRIVATE SETTLEMENT REASON/);
  await db.patch(processingCancellation._id, { status: 'attention' });
  assert.match((await answer.handler(ctx, cancellationStatus)).answer, /needs attention/i);
  await db.delete(processingCancellation._id);
  const approval = put('admin_cancellation_settlements', {
    bookingId: booking._id, accountId: account._id, state: 'refund_pending', providerStatus: 'awaiting_approval',
  });
  await db.patch(booking._id, { cancellationDecision: { kind: 'full_refund', adminSettlementId: approval._id } });
  assert.match((await answer.handler(ctx, cancellationStatus)).answer, /awaiting Stripe approval/i);
  await db.patch(approval._id, { accountId: other._id });
  assert.doesNotMatch((await answer.handler(ctx, cancellationStatus)).answer, /awaiting Stripe approval/i);
  await db.patch(approval._id, { accountId: account._id, state: 'settled', providerStatus: 'succeeded' });
  const inconsistentCancellation = await answer.handler(ctx, cancellationStatus);
  assert.match(inconsistentCancellation.answer, /settlement is marked complete.*booking still shows confirmed/i);
  assert.doesNotMatch(inconsistentCancellation.answer, /website records this rental as cancelled/i);
  await db.patch(booking._id, { status: 'cancelled' });
  const settledCancellation = await answer.handler(ctx, cancellationStatus);
  assert.match(settledCancellation.answer, /records this rental as cancelled/i);
  assert.match(settledCancellation.answer, /saved cancellation settlement is complete/i);
  const stockReleaseQuestion = { ...args, question: 'Has the cancellation released the stock?' };
  await db.patch(booking._id,{rmv2SyncStatus:'pending',rmv2Revision:8,rmv2DeliveredRevision:7});
  const cancellationStock = put('reservations',{bookingId:booking._id,status:'hold',holdExpiresAt:Date.now()+60000});
  const drainingCancellation = await answer.handler(ctx,stockReleaseQuestion);
  assert.match(drainingCancellation.answer,/website still shows an open stock reservation/i);
  assert.match(drainingCancellation.answer,/rental manager update is pending/i);
  await db.patch(cancellationStock._id,{status:'cancelled'});
  await db.patch(booking._id,{rmv2SyncStatus:'delivered',rmv2DeliveredRevision:8});
  const syncedCancellation = await answer.handler(ctx,stockReleaseQuestion);
  assert.match(syncedCancellation.answer,/website shows no open reservations/i);
  assert.match(syncedCancellation.answer,/rental manager acknowledged the latest cancellation update/i);
  assert.equal(syncedCancellation.proposedAction,undefined);
  await db.patch(booking._id,{rmv2DeliveredRevision:7});
  assert.match((await answer.handler(ctx,stockReleaseQuestion)).answer,/no acknowledgment for this cancellation revision/i);
  await db.patch(booking._id,{rmv2SyncStatus:'attention'});
  assert.match((await answer.handler(ctx,stockReleaseQuestion)).answer,/rental manager update needs review/i);
  await db.delete(cancellationStock._id);
  await db.patch(booking._id,{rmv2SyncStatus:undefined,rmv2Revision:undefined,rmv2DeliveredRevision:undefined});
  await db.patch(booking._id, { status: 'confirmed', cancellationDecision: undefined });
  assert.match((await answer.handler(ctx,stockReleaseQuestion)).answer,/still records this rental as confirmed/i);
  await db.delete(approval._id);
  assert.equal(providerCalls, providersBeforeItems, 'Cancellation status is answered from the selected rental without the model');

  const itemAnswer = await answer.handler(ctx, { ...args, bookingId: itemsBooking._id, question: 'Show me the items in this rental' });
  assert.equal(itemAnswer.rentalItems.items[0].title, 'Sony FX3 camera');
  assert.match(itemAnswer.answer, /photos, quantities and item dates/i);
  assert.equal(providerCalls, providersBeforeItems, 'The scoped rental-item tile uses trusted read-only facts, not model inference');
  const deliveryBooking = put('bookings', {
    accountId: account._id, guestEmail: account.email, status: 'confirmed', fulfilment: 'pickup',
    address: 'Trafalgar Square, London, WC2N 5EJ', pickupTime: '09:00', returnTime: '18:00',
    lineItems: [{ listingId: 'listing-delivery-test', title: 'Camera', start: 1900000000000, end: 1900000086400, qty: 1, pickupTime: '09:00', returnTime: '18:00' }],
  });
  const deliveryProposal = await answer.handler(ctx, { ...args, bookingId: deliveryBooking._id, question: 'Send one-way delivery quote to 10 Example Street, London, WC2N 5EJ' });
  assert.equal(deliveryProposal.proposedAction, 'deliveryQuote', 'an explicit quote request becomes a reviewable staff action');
  assert.equal(deliveryProposal.deliveryQuoteLegs, 'one_way');
  assert.equal(deliveryProposal.deliveryQuoteAddress, '10 Example Street, London, WC2N 5EJ');
  assert.equal(deliveryProposal.deliveryQuoteExpectedSourceAddress, deliveryBooking.address);
  assert.equal(deliveryProposal.deliveryQuoteExpectedFingerprint, deliveryQuoteMath.rentalDeliveryBookingFingerprint(deliveryBooking));
  assert.equal(providerCalls, 0, 'Preparing the quote proposal does not involve the model');
  const ambiguousDelivery = await answer.handler(ctx, { ...args, bookingId: deliveryBooking._id, question: 'Send a one-way and round-trip delivery quote to 10 Example Street, London, WC2N 5EJ' });
  assert.equal(ambiguousDelivery.proposedAction, undefined, 'conflicting delivery legs never produce an actionable proposal');
  assert.match(ambiguousDelivery.answer, /Choose one delivery type/);
  let preAuthorizedContextReads = 0;
  const missingRentalScope = { runQuery: async (ref, queryArgs) => {
    if (ref === 'rentalChat.ownerDraftContext') return ownerDraftContext.handler(context, queryArgs);
    if (ref === 'adminGafferScope.recheck') throw Error('unauthorized');
    if (ref === 'chat._gafferContext') { preAuthorizedContextReads++; return {}; }
    throw Error(`Unexpected query ${ref}`);
  } };
  await assert.rejects(answer.handler(missingRentalScope, { ...args, question: 'What is the rental status?' }), /unauthorized/);
  assert.equal(preAuthorizedContextReads, 0, 'Gaffer checks selected-rental read scope before loading private booking or chat facts');
  assert.equal(providerCalls, 0, 'A denied rental scope never reaches the model');
  await db.patch(account._id, { emailVerifiedAt: Date.now() - 1000 });
  const savedEmailThread = put('email_threads', {
    accountId: account._id, bookingId: booking._id, email: account.email, verifiedRenterEmail: account.email,
    subject: 'Rental verification question', status: 'open', createdAt: 100, updatedAt: 200, lastAt: 200,
    lastDirection: 'in', lastText: 'Address proof accepted.', unreadOwner: 0,
  });
  put('email_messages', { threadId: savedEmailThread._id, bookingId: booking._id, direction: 'in', sender: account.email, recipient: 'info@dbcinemarentals.com', subject: 'Rental verification question', text: 'We accepted the address proof. Sign in here: https://dbcinemarentals.com/login?token=SECRET_EMAIL_TOKEN. Contact me at first@example.invalid or +44 7700 900123.', at: 150, providerId: 'PRIVATE_EMAIL_PROVIDER_ID' });
  put('email_messages', { threadId: savedEmailThread._id, bookingId: booking._id, direction: 'out', sender: 'info@dbcinemarentals.com', recipient: account.email, subject: 'Re: Rental verification question', text: 'Thanks, the rental is confirmed.', at: 200, providerId: 'PRIVATE_OUTBOUND_PROVIDER_ID' });
  put('email_threads', {
    accountId: account._id, bookingId: booking._id, email: account.email, verifiedRenterEmail: account.email,
    subject: 'Quarantined copy', status: 'open', createdAt: 101, updatedAt: 201, lastAt: 201,
    lastDirection: 'in', lastText: 'DO_NOT_INCLUDE_QUARANTINED', unreadOwner: 0, quarantineReason: 'untrusted sender',
  });
  put('email_threads', {
    accountId: other._id, bookingId: booking._id, email: other.email, verifiedRenterEmail: other.email,
    subject: 'Foreign copy', status: 'open', createdAt: 102, updatedAt: 202, lastAt: 202,
    lastDirection: 'in', lastText: 'DO_NOT_INCLUDE_FOREIGN', unreadOwner: 0,
  });
  const emailFacts = await selectedRentalRequests.handler(context, { token: args.token, accountId: account._id, bookingId: booking._id, includeEmailHistory: true });
  assert.equal(emailFacts.emailHistory.threads.length, 1, 'Only the verified selected-rental email thread is returned');
  assert.equal(emailFacts.emailHistory.threads[0].messages.length, 2);
  assert.doesNotMatch(JSON.stringify(emailFacts.emailHistory), /DO_NOT_INCLUDE|SECRET_EMAIL_TOKEN|PRIVATE_EMAIL_PROVIDER_ID|first@example\.invalid|\+44 7700 900123/,
    'Gaffer email context excludes quarantined or foreign threads, bearer links, contact values and provider IDs');
  await assert.rejects(selectedRentalRequests.handler(context, { token: 'renter-token', accountId: account._id, bookingId: booking._id, includeEmailHistory: true }), /unauthorized/);
  await answer.handler(ctx, { ...args, question: 'What did the customer email us about?' });
  assert.match(prompt, /We accepted the address proof/);
  assert.doesNotMatch(prompt, /DO_NOT_INCLUDE|SECRET_EMAIL_TOKEN|PRIVATE_EMAIL_PROVIDER_ID|first@example\.invalid|\+44 7700 900123/,
    'Only redacted scoped email excerpts reach the model');
  assert.match(systemPrompt, /bounded set of saved messages linked to this verified account and selected rental, not a live Gmail fetch/i);
  await answer.handler(ctx, { ...args, question: 'Did they reply?', previousQuestions: ['What did the customer email us about?'] });
  assert.match(prompt, /We accepted the address proof/);
  assert.match(prompt, /Thanks, the rental is confirmed/,
    'A short follow-up about a reply reuses only the selected rental’s verified email context');
  assert.doesNotMatch(prompt, /DO_NOT_INCLUDE|SECRET_EMAIL_TOKEN|PRIVATE_EMAIL_PROVIDER_ID|first@example\.invalid|\+44 7700 900123/,
    'Follow-up email context retains the same redaction and thread-scope protections');
  await answer.handler(ctx, { ...args, question: 'What is the current verification status?' });
  assert.equal(JSON.parse(prompt).rental.requests.emailHistory, null, 'Unrelated questions do not pull email history into the model context');
  const providerCallsBeforeEmailStatus = providerCalls, contextReadsBeforeEmailStatus = contextReads;
  const pendingRequestStatus = await answer.handler(ctx, { ...args, question: 'What pending requests are there for this rental?' });
  assert.match(pendingRequestStatus.answer, /cancellation.*awaiting review/i);
  assert.match(pendingRequestStatus.answer, /extension.*awaiting payment/i);
  assert.doesNotMatch(pendingRequestStatus.answer, /refund request|private/i, 'A request from a different account is never reported');
  assert.match(pendingRequestStatus.answer, /recent saved records/i);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus, 'Pending request status uses saved records directly');
  const caseStatus = await answer.handler(ctx, { ...args, question: 'Are there any open cases for this rental?' });
  assert.match(caseStatus.answer, /damage.*open/i);
  assert.doesNotMatch(caseStatus.answer, /theft|private/i);
  assert.equal(caseStatus.proposedAction, undefined);
  assert.deepEqual(caseStatus.controlIds, ['case-history']);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus, 'Case status uses its saved records directly');
  const caseStatusFollowup = await answer.handler(ctx, { ...args, previousQuestions: ['Are there any open cases for this rental?'], question: 'Are any still open?' });
  assert.match(caseStatusFollowup.answer, /damage.*open/i);
  const pendingRequestFollowup = await answer.handler(ctx, { ...args, previousQuestions: ['What pending requests are there for this rental?'], question: 'Which ones are still open?' });
  assert.match(pendingRequestFollowup.answer, /extension.*awaiting payment/i);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus, 'Case follow-ups use saved records directly');
  const pickupEmailStatus = await answer.handler(ctx, { ...args, question: 'Was the pickup reminder email delivered?' });
  assert.match(pickupEmailStatus.answer, /provider accepted the email/i);
  assert.match(pickupEmailStatus.answer, /no delivery status is recorded/i);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus, 'Saved email status is answered from the selected rental ledger, not inferred by the model');
  assert.equal(contextReads, contextReadsBeforeEmailStatus, 'Email status lookup does not fetch unrelated model context');
  const remindersStatus = await answer.handler(ctx, { ...args, question: 'Were the pickup reminder and return reminder emails delivered?' });
  assert.match(remindersStatus.answer, /pickup reminder.*provider accepted the email/i);
  assert.match(remindersStatus.answer, /no saved return reminder send record/i);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus, 'Explicitly named emails use their individual saved records');
  await db.patch(pickupDelivery._id, { sentAt: Date.UTC(2030, 6, 12, 9, 15) });
  const pickupEmailTime = await answer.handler(ctx, { ...args, question: 'When was the pickup reminder email sent?' });
  assert.match(pickupEmailTime.answer, /12 Jul 2030 at 10:15 London time/i);
  assert.match(pickupEmailTime.answer, /no delivery status is recorded/i);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus);
  await db.patch(pickupDelivery._id, { sentAt: 457 });
  for (const [status, response] of [
    ['unconfirmed', /delivery could not be confirmed.*check.*before/i],
    ['complained', /reported the email as spam.*another way/i],
    ['delivery_delayed', /delivery is delayed/i],
  ]) {
    await db.patch(pickupDelivery._id, { providerDeliveryStatus: status });
    const result = await answer.handler(ctx, { ...args, question: 'Was the pickup reminder email delivered?' });
    assert.match(result.answer, response);
    assert.equal(providerCalls, providerCallsBeforeEmailStatus);
  }
  await db.patch(pickupDelivery._id, { providerDeliveryStatus: 'delivered' });
  const pickupDeliveryFollowup = await answer.handler(ctx, {
    ...args,
    previousQuestions: ['What about the pickup reminder email?'],
    question: 'Did it get delivered?',
  });
  assert.match(pickupDeliveryFollowup.answer, /provider confirmed delivery/i);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus, 'A short follow-up reads the fresh delivery record');
  const pickupDeliveryTime = await answer.handler(ctx, { ...args, question: 'When was the pickup reminder email delivered?' });
  assert.match(pickupDeliveryTime.answer, /no recorded delivery time/i);
  assert.match(pickupDeliveryTime.answer, /provider confirmed delivery/i);
  assert.doesNotMatch(pickupDeliveryTime.answer, /recorded send time/i);
  await db.patch(pickupDelivery._id, { providerDeliveryStatus: 'accepted' });
  const missingEmailStatus = await answer.handler(ctx, { ...args, question: 'Was the return reminder email delivered?' });
  assert.match(missingEmailStatus.answer, /no saved return reminder send record/i);
  assert.match(missingEmailStatus.answer, /check the email timeline for earlier attempts/i);
  assert.doesNotMatch(missingEmailStatus.answer, /does not prove|does not guarantee/i);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus, 'A missing saved record never becomes an invented provider result');
  const confirmationDelivery = put('rental_email_deliveries', { bookingId: booking._id, kind: 'payment', state: 'sent', providerDeliveryStatus: 'delivered', recipientEmail: account.email });
  const confirmationStatus = await answer.handler(ctx, { ...args, question: 'Did the renter receive the booking confirmation email?' });
  assert.match(confirmationStatus.answer, /provider confirmed delivery/i);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus);
  await db.delete(confirmationDelivery._id);
  const priceInvoiceDelivery = put('rental_email_deliveries', { bookingId: booking._id, kind: 'price_adjustment_invoice', state: 'sent', providerDeliveryStatus: 'bounced', recipientEmail: account.email });
  const priceInvoiceStatus = await answer.handler(ctx, { ...args, question: 'Was the price-adjustment invoice delivered?' });
  assert.match(priceInvoiceStatus.answer, /bounced/i);
  assert.deepEqual(priceInvoiceStatus.controlIds, ['invoices']);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus);
  await db.delete(priceInvoiceDelivery._id);
  const adjustmentThread = put('email_threads', { accountId:account._id, bookingId:booking._id, email:account.email, verifiedRenterEmail:account.email, updatedAt:900 });
  const adjustmentReceipt = put('active_exchange_adjustment_receipts', { accountId:account._id, bookingId:booking._id });
  const adjustmentMail = put('email_messages', { threadId:adjustmentThread._id, bookingId:booking._id, direction:'out',
    providerId:`rental-context:rental-invoice:active-exchange-${adjustmentReceipt._id}`, recipient:account.email, sender:'info@dbcinemarentals.com',
    state:'sent', at:900, subject:'PRIVATE ADJUSTMENT DOCUMENT', recipientDeliveryStatuses:[{recipient:account.email,status:'delivered',at:1000}] });
  const creditNoteReceipt = put('rental_swap_adjustment_receipts', { accountId:account._id, bookingId:booking._id, documentType:'credit_note' });
  const creditNoteMail = put('email_messages', { threadId:adjustmentThread._id, bookingId:booking._id, direction:'out',
    providerId:`rental-context:rental-return:swap-${creditNoteReceipt._id}`, recipient:account.email, sender:'info@dbcinemarentals.com',
    state:'sent', at:950, recipientDeliveryStatuses:[{recipient:account.email,status:'bounced',at:1000}] });
  const adjustmentStatus = await answer.handler(ctx, { ...args, question: 'Was the equipment change invoice delivered?' });
  assert.match(adjustmentStatus.answer,/provider confirmed delivery/i);
  assert.doesNotMatch(adjustmentStatus.answer, /PRIVATE ADJUSTMENT DOCUMENT/);
  assert.deepEqual(adjustmentStatus.controlIds,['invoices']);
  assert.equal(providerCalls,providerCallsBeforeEmailStatus);
  assert.match((await answer.handler(ctx, { ...args, question:'Was the equipment change credit note delivered?' })).answer,/bounced/i,
    'the latest credit note and supplementary invoice report their own delivery outcomes');
  await db.patch(adjustmentMail._id,{state:'uncertain',recipientDeliveryStatuses:undefined});
  assert.match((await answer.handler(ctx, { ...args, question:'Was the equipment change invoice delivered?' })).answer,/uncertain result/i);
  await db.patch(adjustmentReceipt._id,{accountId:other._id});
  assert.match((await answer.handler(ctx, { ...args, question:'Was the equipment change invoice delivered?' })).answer,/no saved.*send record/i);
  await db.delete(adjustmentMail._id);
  await db.delete(creditNoteMail._id);
  await db.delete(adjustmentThread._id);
  const failedEmailStatus = await answer.handler(ctx, { ...args, question: 'Did the time change email send?' });
  assert.match(failedEmailStatus.answer, /time-change send failed/i);
  assert.match(failedEmailStatus.answer, /open its email record for the reason/i);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus);
  const legacyReceiptStatus = await answer.handler(ctx, { ...args, question: 'Was the receipt email delivered?' });
  assert.match(legacyReceiptStatus.answer, /recipient does not match the current account/i);
  assert.match(legacyReceiptStatus.answer, /provider confirmed delivery/i);
  assert.equal(providerCalls, providerCallsBeforeEmailStatus);
  for (const [question, response] of [
    ['Did the verification link bounce?', /no saved verification link send record/i],
    ['Verification link delivery status', /no saved verification link send record/i],
    ['Did the verification reminder email bounce?', /provider accepted the email/i],
    ['Has the payment verification email arrived?', /no saved verification link send record/i],
  ]) {
    const result = await answer.handler(ctx, { ...args, question });
    assert.match(result.answer, response);
    assert.equal(providerCalls, providerCallsBeforeEmailStatus, 'Delivery wording still uses the saved rental record');
  }
  await answer.handler(ctx, {
    ...args,
    previousQuestions: ['What about the pickup reminder email?', 'Tell me the verification status'],
    question: 'Did it get delivered?',
  });
  assert.equal(providerCalls, providerCallsBeforeEmailStatus + 1, 'An intervening topic prevents reuse of an old delivery subject');
  contextReads = 0; providerCalls = 0;
  const providerCallsBeforeShortcuts = providerCalls;
  const cashBooking = put('bookings', {
    accountId: account._id, guestEmail: account.email, status: 'confirmed', currency: 'GBP', lineItems: [],
    total: 120, depositAmount: 20, checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP',
    checkoutPaymentAmountPence: 12000, checkoutPaidAt: 123456, stripePaymentIntentId: 'pi_PRIVATE_CASH',
  });
  const cashQuestion = { ...args, bookingId: cashBooking._id, question: 'How much did we actually make on this rental?' };
  const extraDraftRequest = { ...cashQuestion, question: "Prepare an additional payment of £12.50 for this rental" };
  const extraDraft = await answer.handler(ctx, extraDraftRequest);
  assert.deepEqual(extraDraft.controlIds, ['price-adjustment']);
  assert.equal(extraDraft.extraPaymentDraft.current, 100, 'Refundable security is excluded');
  assert.equal(extraDraft.extraPaymentDraft.newTotal, 112.5);
  assert.equal(extraDraft.extraPaymentDraft.delta, 12.5);
  assert.match(extraDraft.answer, /accept and pay/);
  assert.equal((await db.get(cashBooking._id)).activePriceAdjustmentId, undefined, 'Preview cannot create or send a proposal');
  await assert.rejects(answer.handler(ctx, { ...extraDraftRequest, token: 'renter-token' }), /unauthorized/i);
  await assert.rejects(answer.handler(ctx, { ...extraDraftRequest, accountId: other._id }), /Conversation unavailable/i);
  const sendExtraDraft = { token: args.token, bookingId: cashBooking._id, requestId: 'gaffer-price-draft-fixture', confirmed: true, newTotal: 112.5, expectedSnapshot: extraDraft.extraPaymentDraft.snapshot };
  await assert.rejects(proposePrice.handler(context, { ...sendExtraDraft, expectedAccountId: other._id }), /Conversation unavailable/i);
  await assert.rejects(proposePrice.handler(context, { ...sendExtraDraft, expectedAccountId: account._id, expectedSnapshot: 'stale-price' }), /changed after price review/i);
  const checkoutPaymentQuestion = { ...cashQuestion, question: 'Was this booking paid for?' };
  const beforeCheckoutPaymentAnswer = providerCalls;
  for (const question of [checkoutPaymentQuestion.question, "Did the payment go through?"]) {
    const paymentStatus = await answer.handler(ctx, { ...checkoutPaymentQuestion, question });
    assert.match(paymentStatus.answer, /records a £120\.00 card payment for checkout/i);
    assert.deepEqual(paymentStatus.controlIds, ['checkout-payment-status']);
    assert.equal(paymentStatus.proposedAction, undefined);
  }
  assert.equal(providerCalls, beforeCheckoutPaymentAnswer, 'Checkout payment status reads the saved record directly');
  const creditCheckout = put('bookings', {
    accountId: account._id, status: 'pending_verification', currency: 'GBP', subtotal: 100, total: 0,
    creditApplied: 100, checkoutCreditState: 'spent', checkoutExpectedAmountPence: 0,
    checkoutPaymentAmountPence: 0, checkoutPaymentCurrency: 'GBP', checkoutPaymentStatus: 'no_payment_required', checkoutPaidAt: 123456,
  });
  const creditCheckoutAnswer = await answer.handler(ctx, { ...checkoutPaymentQuestion, bookingId: creditCheckout._id });
  assert.match(creditCheckoutAnswer.answer, /covered by account credit/i);
  assert.doesNotMatch(creditCheckoutAnswer.answer, /£0\.00 card payment|is verified/i);
  await db.delete(creditCheckout._id);
  const paymentPart = { paymentIntentId: cashBooking.stripePaymentIntentId, amountPence: 1500, status: 'succeeded', stripeRefundId: 're_PRIVATE' };
  const refund = put('rental_refunds', { bookingId: cashBooking._id, status: 'succeeded', amountPence: 1500, allocations: [paymentPart], parts: [paymentPart] });
  const capacityQuestion = { ...cashQuestion, question: 'How much can I refund on this rental?' };
  const refundCapacity = await answer.handler(ctx, capacityQuestion);
  assert.match(refundCapacity.answer, /remaining refund limit of £85\.00, excluding refundable security/);
  assert.deepEqual(refundCapacity.controlIds, ['refund']);
  assert.equal(refundCapacity.proposedAction, undefined);
  assert.doesNotMatch(JSON.stringify(refundCapacity), /pi_PRIVATE|re_PRIVATE/);
  const issuedCredit = put('credit_issues', { bookingId: cashBooking._id, accountId: account._id, amountPence: 500 });
  assert.match((await answer.handler(ctx, capacityQuestion)).answer, /£80\.00/);
  await db.patch(issuedCredit._id,{amountPence:8500});
  const exhaustedCapacity = await answer.handler(ctx, capacityQuestion);
  assert.match(exhaustedCapacity.answer, /no remaining rental amount to refund/);
  assert.deepEqual(exhaustedCapacity.controlIds, ['rental-refund-status']);
  await db.delete(issuedCredit._id);
  const pendingRefund = put('rental_refunds', { bookingId: cashBooking._id, status: 'pending', amountPence: 500 });
  const blockedCapacity = await answer.handler(ctx, capacityQuestion);
  assert.match(blockedCapacity.answer, /existing refund needs to settle or be checked first/);
  assert.deepEqual(blockedCapacity.controlIds, ['rental-refund-status']);
  await db.delete(pendingRefund._id);
  await assert.rejects(selectedRentalRefundCapacity.handler(context, { token:'renter-token', accountId:account._id, bookingId:cashBooking._id }), /unauthorized/);
  await assert.rejects(selectedRentalRefundCapacity.handler(context, { token:args.token, accountId:other._id, bookingId:cashBooking._id }), /Conversation unavailable/);
  const readsBeforeCash = contextReads, providerCallsBeforeCash = providerCalls;
  const cashAnswer = await answer.handler(ctx, cashQuestion);
  assert.match(cashAnswer.answer, /£85\.00/);
  assert.doesNotMatch(cashAnswer.answer, /pi_PRIVATE|re_PRIVATE|£120\.00/);
  assert.equal(contextReads, readsBeforeCash); assert.equal(providerCalls, providerCallsBeforeCash, 'Revenue is answered from the selected rental ledger');
  await assert.rejects(answer.handler(ctx, { ...cashQuestion, accountId: other._id }), /Conversation unavailable/);
  await assert.rejects(selectedRentalCash.handler(context, { token: 'renter-token', accountId: account._id, bookingId: cashBooking._id }), /unauthorized/);
  await db.patch(cashBooking._id, { checkoutPaymentStatus: 'pending' });
  assert.match((await answer.handler(ctx, checkoutPaymentQuestion)).answer, /cannot establish.*checkout payment/i);
  assert.match((await answer.handler(ctx, cashQuestion)).answer, /can’t confirm/i, 'Incomplete accounting must not be reported as a zero balance');
  await db.delete(refund._id);
  await db.delete(cashBooking._id);
  const invoiceReads = [];
  let invoiceAvailable = true;
  const invoiceContext = {...ctx, runQuery: async (ref, queryArgs) => {
    if (ref !== 'bookings.adminRentalDocumentAvailability') return ctx.runQuery(ref, queryArgs);
    if (queryArgs.phase === 'return') return false;
    invoiceReads.push(queryArgs);
    return invoiceAvailable;
  }};
  const invoiceArgs = {...args, question: 'Download the invoice for this rental'};
  await assert.rejects(answer.handler(invoiceContext, {...invoiceArgs, token:'renter-token'}), /unauthorized/);
  assert.equal(invoiceReads.length,0);
  const readyInvoice = await answer.handler(invoiceContext, invoiceArgs);
  assert.equal(readyInvoice.invoiceReady,true);
  assert.deepEqual(invoiceReads,[{token:args.token,bookingId:booking._id,expectedAccountId:account._id,phase:'invoice'}]);
  assert.doesNotMatch(JSON.stringify(readyInvoice),/PRIVATE PDF ADDRESS|DBC-FIXTURE/);
  invoiceAvailable = false;
  const unavailableInvoice = await answer.handler(invoiceContext, invoiceArgs);
  assert.equal(unavailableInvoice.invoiceReady,undefined);
  assert.deepEqual(unavailableInvoice.controlIds,['invoices']);
  const returnArgs = {...args, question: 'Could you send me the return statement for this rental?'};
  assert.equal((await answer.handler(invoiceContext, returnArgs)).returnStatementReady,undefined);
  const settledInvoice = {...invoiceContext, runQuery: async (ref, queryArgs) =>
    ref === 'bookings.adminRentalDocumentAvailability' && queryArgs.phase === 'return'
      ? (() => { assert.deepEqual(queryArgs, { token:args.token,bookingId:booking._id,expectedAccountId:account._id,phase:'return' }); return true; })()
      : invoiceContext.runQuery(ref, queryArgs)
  };
  const readyReturn = await answer.handler(settledInvoice, returnArgs);
  assert.equal(readyReturn.returnStatementReady,true);
  assert.equal(readyReturn.invoiceReady,undefined);
  assert.doesNotMatch(JSON.stringify(readyReturn),/PRIVATE-RETURN-DOC|DBC-FIXTURE/);
  const documentBooking = put('bookings',{accountId:account._id,status:'returned',paidConfirmedAt:Date.now(),returnStatement:{issuedAt:Date.now()}});
  const documentArgs = {token:args.token,bookingId:documentBooking._id,expectedAccountId:account._id};
  assert.equal(await adminRentalDocumentAvailability.handler(context,{...documentArgs,phase:'invoice'}),true);
  assert.equal(await adminRentalDocumentAvailability.handler(context,{...documentArgs,phase:'return'}),true);
  assert.equal(await adminRentalDocumentAvailability.handler(context,{...documentArgs,token:'renter-token',phase:'invoice'}),false);
  assert.equal(await adminRentalDocumentAvailability.handler(context,{...documentArgs,expectedAccountId:other._id,phase:'return'}),false);
  await db.patch(documentBooking._id,{priceAdjustmentCharges:[{}]});
  assert.equal(await adminRentalDocumentAvailability.handler(context,{...documentArgs,phase:'invoice'}),false);
  assert.equal(await adminRentalDocumentAvailability.handler(context,{...documentArgs,phase:'return'}),true);
  await db.patch(documentBooking._id,{priceAdjustmentCharges:undefined});
  const manyAssessments = Array.from({length:101},()=>put('rental_security_charges',{bookingId:documentBooking._id}));
  assert.equal(await adminRentalDocumentAvailability.handler(context,{...documentArgs,phase:'invoice'}),false);
  assert.equal(await adminRentalDocumentAvailability.handler(context,{...documentArgs,phase:'return'}),true);
  await Promise.all(manyAssessments.map(row=>db.delete(row._id)));
  await db.delete(documentBooking._id);
  invoiceAvailable = true;
  assert.equal((await answer.handler(invoiceContext,{...args,question:'Could you get the original rental invoice for this booking?'})).invoiceReady,true);
  const supplementaryArgs = {...args, question: 'Download the supplementary price adjustment invoice for this rental'};
  const supplementary = {...ctx, runQuery: async (ref, queryArgs) => {
    if (ref !== 'adminGafferPayment.selectedPriceAdjustmentInvoices') return ctx.runQuery(ref, queryArgs);
    assert.deepEqual(queryArgs, { token: args.token, accountId: account._id, bookingId: booking._id });
    return { documents: [{ adjustmentId: 'adjustment-fixture', number: 'DBC-PA-FIXTURE' }], incomplete: false };
  }};
  const readySupplementary = await answer.handler(supplementary, supplementaryArgs);
  assert.deepEqual(readySupplementary.priceAdjustmentInvoices, [{ adjustmentId: 'adjustment-fixture', number: 'DBC-PA-FIXTURE' }]);
  assert.equal(readySupplementary.invoiceReady, undefined);
  const missingSupplementary = {...ctx, runQuery: async (ref, queryArgs) => ref === 'adminGafferPayment.selectedPriceAdjustmentInvoices'
    ? { documents: [], incomplete: true } : ctx.runQuery(ref, queryArgs) };
  assert.deepEqual((await answer.handler(missingSupplementary, supplementaryArgs)).controlIds, ['invoices']);
  await assert.rejects(answer.handler(supplementary, {...supplementaryArgs, token:'renter-token'}), /unauthorized/);
  const reassignedSupplementary = {...ctx, runQuery: async (ref, queryArgs) => {
    if (ref !== 'adminGafferPayment.selectedPriceAdjustmentInvoices') return ctx.runQuery(ref, queryArgs);
    await db.patch(booking._id, {accountId: other._id});
    return { documents: [{ adjustmentId: 'adjustment-fixture', number: 'DBC-PA-FIXTURE' }], incomplete: false };
  }};
  try { await assert.rejects(answer.handler(reassignedSupplementary, supplementaryArgs), /Conversation unavailable/); }
  finally {await db.patch(booking._id, {accountId: account._id});}
  const deliveryInvoiceArgs = {...args, question: 'Can you download the delivery invoices for this rental?'};
  const deliveryDocument = { receiptId: 'delivery-invoice-fixture', deliveryLegs: 'collection_only', issuedAt: 123 };
  let deliveryInvoiceReads = 0;
  const deliveryInvoiceContext = {...ctx, runQuery: async (ref, queryArgs) => {
    if (ref !== 'deliveryInvoice.selectedDeliveryInvoices') return ctx.runQuery(ref, queryArgs);
    deliveryInvoiceReads++;
    assert.deepEqual(queryArgs, { token: args.token, bookingId: booking._id, expectedAccountId: account._id });
    return { documents: [deliveryDocument], incomplete: false };
  }};
  await assert.rejects(answer.handler(deliveryInvoiceContext, {...deliveryInvoiceArgs, token:'renter-token'}), /unauthorized/);
  assert.equal(deliveryInvoiceReads, 0);
  assert.deepEqual((await answer.handler(deliveryInvoiceContext, deliveryInvoiceArgs)).deliveryInvoices, [deliveryDocument]);
  assert.equal(deliveryInvoiceReads, 1);
  const reassignedDeliveryInvoice = {...ctx, runQuery: async (ref, queryArgs) => {
    if (ref !== 'deliveryInvoice.selectedDeliveryInvoices') return ctx.runQuery(ref, queryArgs);
    await db.patch(booking._id, {accountId: other._id});
    return {documents:[deliveryDocument], incomplete:false};
  }};
  try { await assert.rejects(answer.handler(reassignedDeliveryInvoice, deliveryInvoiceArgs), /Conversation unavailable/); }
  finally {await db.patch(booking._id, {accountId: account._id});}
  const reassignedInvoice = {...invoiceContext, runQuery: async (ref, queryArgs) => {
    if (ref !== 'bookings.adminRentalDocumentAvailability') return invoiceContext.runQuery(ref, queryArgs);
    await db.patch(booking._id, {accountId: other._id});
    return true;
  }};
  try { await assert.rejects(answer.handler(reassignedInvoice, invoiceArgs), /Conversation unavailable/); }
  finally {await db.patch(booking._id, {accountId: account._id});}
  assert.equal(providerCalls,providerCallsBeforeShortcuts,'The invoice shortcut does not reveal invoice data to an answer provider');
  await assert.rejects(customerContact.handler(context, { token: 'renter-token', accountId: account._id, bookingId: booking._id }), /unauthorized/);
  await assert.rejects(customerContact.handler(context, { token: 'admin-fixture', accountId: other._id, bookingId: booking._id }), /Conversation unavailable/);
  const providersBeforeContact = providerCalls;
  const contactResult = await answer.handler(ctx, { ...args, question: 'What is the customer\'s contact details?' });
  assert.equal(contactResult.answer, 'Account email: first@example.invalid\nAccount phone: Not recorded');
  assert.equal(providerCalls, providersBeforeContact, 'contact details are returned directly without sending them to the model');
  await db.patch(booking._id, { guestEmail: 'booking@example.invalid', guestPhone: '+44 7700 900456' });
  const providersBeforeBookingContact = providerCalls;
  assert.equal((await answer.handler(ctx, { ...args, question: 'What is the booking contact details?' })).answer, 'Booking email: booking@example.invalid\nBooking phone: +44 7700 900456');
  assert.equal(providerCalls, providersBeforeBookingContact, 'booking contact data is never sent to the model');
  for (const question of ["What is the customer's contact details?", 'What is the booking contact details?']) {
    const ownershipRace = { ...ctx, runQuery: async (ref, request) => { const result = await ctx.runQuery(ref, request); if (ref === 'adminGafferScope.customerContact') await db.patch(booking._id, { accountId: other._id }); return result; } };
    try { await assert.rejects(answer.handler(ownershipRace, { ...args, question }), /Conversation unavailable/, 'A changed rental owner cannot receive the previous customer contact'); }
    finally { await db.patch(booking._id, { accountId: account._id }); }
    let firstRead = true;
    const contactRace = { ...ctx, runQuery: async (ref, request) => { const result = await ctx.runQuery(ref, request); if (ref === 'adminGafferScope.customerContact' && firstRead) { firstRead = false; await db.patch(booking._id, { guestPhone: '+44 7700 900999' }); await db.patch(account._id, { phone: '+44 7700 900998' }); } return result; } };
    try { await assert.rejects(answer.handler(contactRace, { ...args, question }), /Contact details changed/, 'A changed phone cannot produce a stale private answer'); }
    finally { await db.patch(booking._id, { guestPhone: '+44 7700 900456' }); await db.patch(account._id, { phone: undefined }); }
  }
  assert.equal((await answer.handler(ctx, { ...args, question: 'Show me this rental phone number' })).answer, 'Booking phone: +44 7700 900456');
  await db.patch(booking._id, { guestPhone: undefined });
  assert.equal((await answer.handler(ctx, { ...args, question: 'Show me the booking phone' })).answer, 'Booking phone: Not recorded', 'missing booking data is not substituted with an account phone');
  await assert.rejects(answer.handler(ctx, { ...args, token: 'renter-token', question: 'What is the booking email?' }), /unauthorized/);
  await assert.rejects(answer.handler(ctx, { ...args, accountId: other._id, question: 'What is the booking email?' }), /Conversation unavailable/);
  assert.equal(providerCalls, providersBeforeBookingContact, 'booking contact data is never sent to the model');
  await db.patch(account._id, { phone: '+44 7700 900123' });
  assert.equal((await answer.handler(ctx, { ...args, question: 'Show me their phone number' })).answer, 'Account phone: +44 7700 900123');
  await db.patch(account._id, { phone: undefined });
  await assert.rejects(answer.handler(ctx, { ...args, token: 'renter-token', question: 'Star this customer' }), /unauthorized/);
  await assert.rejects(answer.handler(ctx, { ...args, accountId: other._id, question: 'Star this customer' }), /Conversation unavailable/);
  const proposal = await answer.handler(ctx, { ...args, question: 'Star this customer' });
  assert.equal(proposal.proposedAction, 'star');
  assert.equal((await db.get(account._id)).adminStarred, undefined, 'proposing does not mutate the account');
  const starArgs = { token: 'admin-fixture', accountId: account._id, bookingId: booking._id, starred: true, expectedRevision: proposal.expectedStarRevision, requestId: '12345678-1234-4234-8234-123456789012' };
  await assert.rejects(setStarredFromRental.handler(context, { ...starArgs, token: 'renter-token' }), /unauthorized/);
  await assert.rejects(setStarredFromRental.handler(context, { ...starArgs, accountId: other._id }), /Conversation unavailable/);
  await setStarredFromRental.handler(context, starArgs);
  await setStarredFromRental.handler(context, starArgs);
  assert.equal((await db.get(account._id)).adminStarred, true, 'confirmed action is safe to repeat');
  const removeProposal = await answer.handler(ctx, { ...args, question: 'Unstar this customer' });
  assert.equal(removeProposal.proposedAction, 'unstar');
  await setStarredFromRental.handler(context, { ...starArgs, starred: false, expectedRevision: removeProposal.expectedStarRevision, requestId: '22345678-1234-4234-8234-123456789012' });
  assert.equal((await db.get(account._id)).adminStarred, undefined);
  const staleProposal = await answer.handler(ctx, { ...args, question: 'Star this customer' });
  await setStarred.handler(context, { token: 'admin-fixture', accountId: account._id, starred: true });
  await setStarred.handler(context, { token: 'admin-fixture', accountId: account._id, starred: false });
  await assert.rejects(setStarredFromRental.handler(context, { ...starArgs, expectedRevision: staleProposal.expectedStarRevision, requestId: '32345678-1234-4234-8234-123456789012' }), /changed in another session/);
  await assert.rejects(setStarredFromRental.handler(context, starArgs), /changed in another session/, 'a retry after another change never reapplies old state');
  const noteProposal = await answer.handler(ctx, { ...args, question: 'Add customer note: Customer prefers afternoon collection.' });
  assert.equal(noteProposal.proposedAction, 'note');
  assert.equal(noteProposal.noteText, 'Customer prefers afternoon collection.');
  const noteArgs = { token: 'admin-fixture', accountId: account._id, bookingId: booking._id, text: noteProposal.noteText, requestId: '12345678-1234-4234-8234-123456789012' };
  await assert.rejects(addNote.handler(context, { ...noteArgs, token: 'renter-token' }), /unauthorized/);
  await assert.rejects(addNote.handler(context, { ...noteArgs, accountId: other._id }), /Conversation unavailable/);
  const noteId = await addNote.handler(context, noteArgs);
  assert.equal(await addNote.handler(context, noteArgs), noteId, 'retries do not create duplicate notes');
  await assert.rejects(addNote.handler(context, { ...noteArgs, text: 'Different note' }), /does not match/);
  const encoreProposal = await answer.handler(ctx, { ...args, question: 'Set Encore tier to 2: Recognised customer' });
  assert.equal(encoreProposal.proposedAction, 'encore');
  assert.equal(encoreProposal.encoreLevel, 2);
  assert.equal(encoreProposal.expectedEncoreLevel, 'automatic');
  assert.equal((await db.get(account._id)).adminEncoreLevel, undefined, 'proposal alone cannot assign benefits');
  const encoreArgs = { token: 'admin-fixture', accountId: account._id, bookingId: booking._id, level: 2, expectedLevel: 'automatic', expectedRevision: encoreProposal.expectedEncoreRevision, requestId: '12345678-1234-4234-8234-123456789013', reason: encoreProposal.encoreReason };
  await assert.rejects(setEncoreLevel.handler(context, { ...encoreArgs, token: 'renter-token' }), /unauthorized/);
  await assert.rejects(setEncoreLevel.handler(context, { ...encoreArgs, accountId: other._id }), /Conversation unavailable/);
  await assert.rejects(setEncoreLevel.handler(context, { ...encoreArgs, expectedRevision: undefined }), /Refresh the Encore proposal/, 'A rental-scoped direct call cannot omit the revision fence');
  const changesBeforeEncore=(tables.get('account_admin_changes')??[]).length;
  await setEncoreLevel.handler(context, encoreArgs);
  await setEncoreLevel.handler(context, encoreArgs);
  assert.equal((tables.get('account_admin_changes')??[]).length,changesBeforeEncore+1,'The exact approved request replay does not create another tier change');
  await assert.rejects(setEncoreLevel.handler(context, { ...encoreArgs, reason: 'A different reason' }), /no longer matches/, 'A request ID cannot be reused for changed particulars');
  assert.equal((await db.get(account._id)).adminEncoreLevel, 2);
  await assert.rejects(setEncoreLevel.handler(context, { ...encoreArgs, level: 3 }), /no longer matches/);
  const clearProposal = await answer.handler(ctx, { ...args, question: 'Set Encore level automatic: Return to earned tier' });
  assert.equal(clearProposal.expectedEncoreLevel, 2);
  await setEncoreLevel.handler(context, { ...encoreArgs, level: 'automatic', expectedLevel: 2, expectedRevision: clearProposal.expectedEncoreRevision, requestId: '12345678-1234-4234-8234-123456789014', reason: clearProposal.encoreReason });
  assert.equal((await db.get(account._id)).adminEncoreLevel, undefined);
  const staleEncore = await answer.handler(ctx, { ...args, question: 'Set Encore tier to 3: Customer service' });
  await setEncoreLevel.handler(context, { token: args.token, accountId: account._id, level: 1, expectedLevel: 'automatic', expectedRevision: account.adminEncoreRevision ?? 0, reason: 'Another admin' });
  await load('convex/accountAdmin.ts').setRentalAccess.handler(context, { token: args.token, accountId: account._id, level: 'automatic', expectedLevel: 'automatic', encoreLevel: 'automatic', expectedEncoreLevel: 1, expectedRevision: account.adminEncoreRevision ?? 0, reason: 'Another admin restored tier' });
  await assert.rejects(setEncoreLevel.handler(context, { ...encoreArgs, level: 3, expectedLevel: staleEncore.expectedEncoreLevel, expectedRevision: staleEncore.expectedEncoreRevision, requestId: '12345678-1234-4234-8234-123456789015', reason: staleEncore.encoreReason }), /changed in another session/, 'A changed-and-restored tier invalidates the old proposal across both mutation paths');
  const creditProposal = await answer.handler(ctx, { ...args, question: 'Grant £12.50 account credit: Service recovery' });
  assert.equal(creditProposal.proposedAction, 'credit');
  assert.equal(creditProposal.creditAccountLabel, account.email);
  assert.equal(creditProposal.creditAmount, 12.5);
  assert.equal((await db.query('credits').collect()).length, 0, 'proposal does not grant credit');
  for (const question of ['Issue £15 account credit for one item', 'Grant £15 credit for the Sony FX3', 'Grant £15 account credit: For the camera only', 'Account credit for an item']) {
    const itemCredit = await answer.handler(ctx, { ...args, question });
    assert.deepEqual(itemCredit.controlIds, ['refund'], question);
    assert.equal(itemCredit.proposedAction, undefined, 'Item credit opens the selected rental’s allocation form');
    assert.match(itemCredit.answer, /select the item.*account credit/i);
    assert.deepEqual(findAccountControls(question).map(control => control.id), ['refund'], question);
  }
  const mixedCredit = await answer.handler(ctx, { ...args, question: 'Grant £15 account credit: For the camera and also cancel the rental' });
  assert.equal(mixedCredit.proposedAction, undefined, 'A mixed action must not become an account-wide grant');
  assert.deepEqual(mixedCredit.controlIds, []);
  const creditArgs = { token: args.token, accountId: account._id, bookingId: booking._id, amount: creditProposal.creditAmount, reason: creditProposal.creditReason, expectedRevision: creditProposal.expectedCreditRevision, requestId: 'credit-12345678-1234-4234-8234-123456789012' };
  await assert.rejects(grantAdmin.handler(context, { ...creditArgs, token: 'renter-token' }), /unauthorized/i);
  await assert.rejects(grantAdmin.handler(context, { ...creditArgs, accountId: other._id }), /Conversation unavailable/);
  const issued = await grantAdmin.handler(context, creditArgs);
  assert.equal((await grantAdmin.handler(context, creditArgs)).creditId, issued.creditId, 'retry does not duplicate credit');
  const secondOwnedBooking = put('bookings', { accountId: account._id, status: 'confirmed' });
  await assert.rejects(grantAdmin.handler(context, { ...creditArgs, bookingId: secondOwnedBooking._id }), /different particulars/, 'a request cannot be replayed for a different rental');
  await assert.rejects(grantAdmin.handler(context, { ...creditArgs, bookingId: undefined }), /different particulars/, 'a rental-bound request cannot be replayed without its rental');
  await assert.rejects(grantAdmin.handler(context, { ...creditArgs, reason: 'Different' }), /different particulars/);
  await assert.rejects(grantAdmin.handler(context, { ...creditArgs, requestId: 'credit-22345678-1234-4234-8234-123456789012' }), /changed in another tab/);
  await assert.rejects(selectedRentalRequests.handler(context, { token: 'renter-token', accountId: account._id, bookingId: booking._id }), /unauthorized/);
  await assert.rejects(selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: other._id, bookingId: booking._id }), /Conversation unavailable/);
  await assert.rejects(checkoutEvidence.handler(context, { token: 'renter-token', accountId: account._id, bookingId: booking._id }), /unauthorized/);
  await assert.rejects(checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: other._id, bookingId: booking._id }), /Conversation unavailable/);
  await assert.rejects(selectedRentalArchive.handler(context, { token: 'renter-token', accountId: account._id, bookingId: booking._id }), /unauthorized/);
  await assert.rejects(selectedRentalArchive.handler(context, { token: 'admin-fixture', accountId: other._id, bookingId: booking._id }), /Conversation unavailable/);
  await assert.rejects(accountRentalHistory.handler(context, { token: 'renter-token', accountId: account._id, bookingId: booking._id }), /unauthorized/);
  await assert.rejects(accountRentalHistory.handler(context, { token: 'admin-fixture', accountId: other._id, bookingId: booking._id }), /Conversation unavailable/);
  const lookupArgs = {token:'admin-fixture',accountId:account._id,bookingId:booking._id,email:other.email};
  assert.equal((await findCustomerByEmail.handler(context,lookupArgs)).found,true);
  await assert.rejects(findCustomerByEmail.handler(context,{...lookupArgs,token:'renter-token'}),/unauthorized/);
  await assert.rejects(findCustomerByEmail.handler(context,{...lookupArgs,accountId:other._id}),/Conversation unavailable/);
  const lookupResult=await answer.handler(ctx,{...args,question:`Find customer ${other.email}`});assert.equal(lookupResult.customerSearchEmail,other.email);assert.match(lookupResult.answer,/Search the directory/);
  const duplicateLookup=put('accounts',{email:other.email});assert.equal((await findCustomerByEmail.handler(context,lookupArgs)).found,false,'Duplicate emails are never identified as a unique customer');await db.delete(duplicateLookup._id);
  const revokedLookupCtx={...ctx,runQuery:async(ref,request)=>{if(ref==='adminGafferScope.recheck')throw Error('Access revoked');return ctx.runQuery(ref,request)}};await assert.rejects(answer.handler(revokedLookupCtx,{...args,question:`Find customer ${other.email}`}),/Access revoked/);
  // answer now rechecks the selected rental before reading any private context;
  // inject the directory race after the lookup result, at the subsequent check.
  let duplicateDuringLookup, duplicateRaceScopeChecks=0;
  const duplicateRaceCtx={...ctx,runQuery:async(ref,request)=>{const value=await ctx.runQuery(ref,request);if(ref==='adminGafferScope.recheck'&&++duplicateRaceScopeChecks===2)duplicateDuringLookup=put('accounts',{email:other.email});return value;}};
  assert.equal((await answer.handler(duplicateRaceCtx,{...args,question:`Find customer ${other.email}`})).customerSearchEmail,undefined,'A new duplicate cannot navigate using a stale unique match');await db.delete(duplicateDuringLookup._id);
  let replacementDuringLookup, replacementRaceScopeChecks=0;
  const replacementRaceCtx={...ctx,runQuery:async(ref,request)=>{const value=await ctx.runQuery(ref,request);if(ref==='adminGafferScope.recheck'&&++replacementRaceScopeChecks===2){await db.patch(other._id,{email:'changed@example.invalid'});replacementDuringLookup=put('accounts',{email:other.email});}return value;}};
  assert.equal((await answer.handler(replacementRaceCtx,{...args,question:`Find customer ${other.email}`})).customerSearchEmail,undefined,'A replacement account cannot inherit a stale unique match');await db.delete(replacementDuringLookup._id);await db.patch(other._id,{email:lookupArgs.email});
  const targetBooking=put('bookings',{_id:'bookings-ABCDEFGH',accountId:other._id,guestEmail:other.email,status:'confirmed',idVerifyStatus:'approved',verificationProvider:'didit',verificationUpdatedAt:Date.UTC(2030,0,14),lineItems:[{title:'Sony FX3 camera',qty:1,start:Date.UTC(2030,0,15,10,30),end:Date.UTC(2030,0,16,10,30)}]}),bookingLookup={token:'admin-fixture',accountId:account._id,bookingId:booking._id,targetId:targetBooking._id};
  assert.equal((await findCustomerByBookingId.handler(context,bookingLookup)).email,other.email);
  await assert.rejects(findCustomerByBookingId.handler(context,{...bookingLookup,token:'renter-token'}),/unauthorized/);await assert.rejects(findCustomerByBookingId.handler(context,{...bookingLookup,accountId:other._id}),/Conversation unavailable/);
  const exactRentalLookup=await answer.handler(ctx,{...args,question:`Find booking ${targetBooking._id}`});assert.equal(exactRentalLookup.customerSearchEmail,other.email);assert.deepEqual(exactRentalLookup.conversationTarget,{accountId:other._id,bookingId:targetBooking._id},'An exact authorized rental lookup returns only the account and booking needed to open that conversation');
  await db.patch(other._id,{name:'Ella Knott',emailVerifiedAt:Date.now()-1000,normalizedEmail:other.email});
  put('messages',{accountId:other._id,bookingId:targetBooking._id,sender:'renter',text:'Can you confirm the pickup? My address: 14 Secret Street, passport number: A12345678. Contact renter@example.invalid https://example.invalid/secret-token',at:201});
  put('messages',{accountId:account._id,bookingId:targetBooking._id,sender:'renter',text:'FOREIGN PRIVATE CHAT MUST NOT LEAK',at:202});
  const globalEmailThread=put('email_threads',{accountId:other._id,bookingId:targetBooking._id,email:other.email,verifiedRenterEmail:other.email,subject:'Pickup question',status:'open',createdAt:201,updatedAt:202,lastAt:202,lastDirection:'in',lastText:'Where should I meet you?',unreadOwner:0});
  put('email_messages',{threadId:globalEmailThread._id,bookingId:targetBooking._id,direction:'in',sender:other.email,recipient:'info@dbcinemarentals.com',subject:'Pickup question',text:'Please confirm the collection point. My postcode: SW1A 1AA. Password: very-secret. Link https://example.invalid/secret.',at:202,providerId:'SECRET_PROVIDER_ID'});
  const duplicateNamedAccount=put('accounts',{name:'Ella Knott',email:'ella.alt@example.invalid'});
  const readOnlySnapshot=async()=>({messages:(await db.query('messages').collect()).length,emailMessages:(await db.query('email_messages').collect()).length,notes:(await db.query('account_admin_notes').collect()).length,changes:(await db.query('account_admin_changes').collect()).length,credits:(await db.query('credits').collect()).length});
  const beforeLookup=await readOnlySnapshot();
  const ambiguousTurn=await answer.handler(ctx,{...args,question:'What did Ella email?'});
  assert.match(ambiguousTurn.answer,/more than one possible match/i,'Name matches require disambiguation');
  assert.match(ambiguousTurn.answer,/DBC-/,'Disambiguation includes rental references');
  assert(!ambiguousTurn.answer.includes('FOREIGN PRIVATE CHAT MUST NOT LEAK'),'Ambiguous lookups never include conversation content');
  assert.equal(ambiguousTurn.conversationTarget,undefined,'An ambiguous customer lookup never offers a conversation target');
  const followupTurn=await answer.handler(ctx,{...args,question:`What did the renter email for ${`DBC-${String(targetBooking._id).slice(-8).toUpperCase()}`}`});
  assert.match(followupTurn.answer,/Can you confirm the pickup\?/,'A DBC reference scopes the saved chat lookup');
  assert.match(followupTurn.answer,/Pickup question/,'Saved email history is available for the uniquely identified rental');
  assert.match(followupTurn.answer,/Sony FX3 camera/,'A uniquely selected rental includes its current saved item details');
  assert.match(followupTurn.answer,/approved.*not a live provider check/i,'Saved verification facts are explicitly distinguished from live Didit checks');
  assert(!followupTurn.answer.includes('FOREIGN PRIVATE CHAT MUST NOT LEAK'),'Foreign account messages are filtered');
  assert(!followupTurn.answer.includes('14 Secret Street')&&!followupTurn.answer.includes('A12345678')&&!followupTurn.answer.includes('very-secret')&&!followupTurn.answer.includes('secret-token')&&!followupTurn.answer.includes('renter@example.invalid'),'Private address, identity, login and contact details are redacted');
  assert.equal(followupTurn.customerSearchEmail,other.email,'Successful lookup exposes only the intended admin directory navigation target');
  assert.deepEqual(followupTurn.conversationTarget,{accountId:other._id,bookingId:targetBooking._id},'An exact DBC reference from a conversation lookup opens only that rental thread');
  assert.deepEqual(await readOnlySnapshot(),beforeLookup,'Global Gaffer lookup is read-only and creates no audit, account or payment mutations');
  await assert.rejects(adminGafferDirectoryLookup.handler(context,{token:'renter-token',search:'Ella Knott'}),/unauthorized/,'Global lookup has no renter/public fallback');
  await db.delete(duplicateNamedAccount._id);
  const uniqueNameTurn=await answer.handler(ctx,{...args,question:'Find customer Ella'});
  assert.equal(uniqueNameTurn.customerSearchEmail,other.email,'A unique bounded name match opens the exact account directory search');assert.deepEqual(uniqueNameTurn.conversationTarget,{accountId:other._id,bookingId:targetBooking._id},'A unique renter with exactly one linked rental can open its existing conversation');
  const secondTargetBooking=put('bookings',{accountId:other._id,guestEmail:other.email,status:'confirmed',idVerifyStatus:'approved',verificationProvider:'didit',lineItems:[{title:'Lens',qty:1,start:Date.UTC(2030,0,15,10,30),end:Date.UTC(2030,0,16,10,30)}]});
  const multiRentalTurn=await answer.handler(ctx,{...args,question:'Find customer Ella'});assert.equal(multiRentalTurn.conversationTarget,undefined,'A customer with multiple linked rentals must choose a specific rental before opening a chat');await db.delete(secondTargetBooking._id);
  let bookingRaceScopeChecks=0;
  const raceLookupCtx={...ctx,runQuery:async(ref,request)=>{const value=await ctx.runQuery(ref,request);if(ref==='adminGafferScope.recheck'&&++bookingRaceScopeChecks===2)await db.patch(targetBooking._id,{accountId:account._id});return value;}};
  const changedOwnerLookup=await answer.handler(raceLookupCtx,{...args,question:`Find booking ${targetBooking._id}`});assert.equal(changedOwnerLookup.customerSearchEmail,undefined,'A changed target owner cannot navigate to the earlier customer');assert.equal(changedOwnerLookup.conversationTarget,undefined,'A stale booking lookup never returns a conversation target');await db.patch(targetBooking._id,{accountId:other._id});
  const duplicateBookingOwner=put('accounts',{email:other.email});assert.equal((await findCustomerByBookingId.handler(context,bookingLookup)).found,false,'Ambiguous email cannot navigate to the wrong account');await db.delete(duplicateBookingOwner._id);await db.patch(targetBooking._id,{accountId:undefined});assert.equal((await findCustomerByBookingId.handler(context,bookingLookup)).found,false,'Legacy email-only booking is not silently linked');await db.delete(targetBooking._id);
  const result = await answer.handler(ctx, args);
  assert.equal(result.answer, 'The address check is waiting.'); assert(Number.isSafeInteger(result.checkedAt));
  const conflictingCase = put('rental_damage_cases', { bookingId: booking._id, accountId: other._id, caseType: 'theft', status: 'open', openedAt: 987654 });
  const scopedCases = (await selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).cases;
  assert.equal(scopedCases.incomplete, true, 'conflicting case ownership makes the history incomplete');
  assert(!scopedCases.records.some(record => record.openedAt === 987654), 'another account’s case must never be sent to the model');
  await db.delete(conflictingCase._id);
  const foreignRequest=put('rental_change_requests',{bookingId:booking._id,accountId:other._id,kind:'refund',status:'pending',detail:'Private request'});
  const foreignExtension=put('booking_change_requests',{bookingId:booking._id,accountId:other._id,type:'extend',status:'pending',extraDays:7});
  const scopedRequests=await selectedRentalRequests.handler(context,{token:'admin-fixture',accountId:account._id,bookingId:booking._id});
  assert.equal(scopedRequests.incomplete,true,'Conflicting request ownership cannot be presented as complete');assert(!scopedRequests.renterRequests.some(row=>row.kind==='refund'));assert(!scopedRequests.bookingChanges.some(row=>row.extraDays===7),'Foreign request details are not returned');
  await db.delete(foreignRequest._id);await db.delete(foreignExtension._id);
  const reminderFacts = JSON.parse(prompt);
  assert.deepEqual(reminderFacts.rental.requests.chatReminders, { source: 'saved_reminder_records', incomplete: false, planState: 'done', records: [
    { kind: 'return', state: 'scheduled', dueAt: 222, finishedAt: null },
    { kind: 'pickup', state: 'sent', dueAt: 111, finishedAt: 112 },
  ] });
  assert.match(reminderFacts.reminderEvidenceNote, /not necessarily seen or delivered as a push/);
  assert(!prompt.includes('PRIVATE_REMINDER_KEY') && !prompt.includes('PRIVATE_MESSAGE_ID') && !prompt.includes('FOREIGN_REMINDER_KEY'));
  assert.equal(contextReads, 1); assert.equal(providerCalls, 1);
  assert.equal(reminderFacts.rental.archiveEvidence, null, 'unrelated questions do not share archive evidence');
  assert.equal(reminderFacts.rental.accountRentalHistory, null, 'unrelated questions do not share account history');
  const previousRental = put('bookings', { accountId: account._id, status: 'returned', pickedUpAt: 100, actualReturnedAt: 200, lineItems: [{ title: 'Previous camera', start: 100, end: 200, qty: 1 }], stripePaymentIntentId: 'HISTORY_PRIVATE' });
  const foreignRental = put('bookings', { accountId: other._id, status: 'returned', lineItems: [{ title: 'FOREIGN_RENTAL', start: 100, end: 200, qty: 1 }] });
  const references = await answer.handler(ctx, { ...args, question: "List this customer's recent booking references" });
  assert.match(references.answer, new RegExp(`DBC-${String(previousRental._id).slice(-8).toUpperCase()}`));
  assert(!references.answer.includes(`DBC-${String(foreignRental._id).slice(-8).toUpperCase()}`), 'A different customer’s reference is not disclosed');
  assert.match(references.answer, /older or unlinked rentals may be missing/i);
  await assert.rejects(answer.handler(ctx, { ...args, token: 'renter-token', question: "List this customer's recent booking references" }), /unauthorized|unavailable/i);
  const revokedCtx = { ...ctx, runQuery: async (ref, request) => { if (ref === 'adminGafferScope.recheck') throw Error('Access revoked'); return ctx.runQuery(ref, request); } };
  await assert.rejects(answer.handler(revokedCtx, { ...args, question: "List this customer's recent booking references" }), /Access revoked/, 'Access is checked again before a history answer is returned');
  await answer.handler(ctx, { ...args, question: 'What did this customer rent on previous bookings?' });
  let history = JSON.parse(prompt).rental.accountRentalHistory;
  assert(history.records.some(row => row.items.some(item => item.title === 'Previous camera')));
  assert(!prompt.includes('FOREIGN_RENTAL') && !prompt.includes('HISTORY_PRIVATE'));
  assert.equal(history.legacyRentalsMayBeOmitted, true);
  const previousRecord = history.records.find(row => row.items.some(item => item.title === 'Previous camera'));
  assert.equal(previousRecord.recordedPickupAt, 100); assert.equal(previousRecord.recordedReturnAt, 200);
  await answer.handler(ctx, { ...args, question: 'When was the last rental returned?' });
  assert(JSON.parse(prompt).rental.accountRentalHistory.records.some(row => row.recordedReturnAt === 200), 'a last-rental question fetches current scoped history');
  for (const question of ['Has this customer rented with us before?', 'Is this their first rental?', 'How many bookings have they made?', 'Have they booked before?']) {
    await answer.handler(ctx, { ...args, question });
    assert(JSON.parse(prompt).rental.accountRentalHistory?.records.some(row => row.recordedReturnAt === 200), `${question} fetches current scoped rental history`);
    assert(!prompt.includes('FOREIGN_RENTAL') && !prompt.includes('HISTORY_PRIVATE'));
  }
  await db.patch(previousRental._id, { pickedUpAt: Date.now() + 60000, actualReturnedAt: -1 });
  const invalidHistory = await accountRentalHistory.handler(context, { token: args.token, accountId: args.accountId, bookingId: args.bookingId });
  const invalidHistoryRecord = invalidHistory.records.find(row => row.items.some(item => item.title === 'Previous camera'));
  assert.equal(invalidHistoryRecord.recordedPickupAt, null); assert.equal(invalidHistoryRecord.recordedReturnAt, null);
  await db.patch(previousRental._id, { pickedUpAt: 100, actualReturnedAt: 200 });
  await answer.handler(ctx, { ...args, question: 'What about that?', previousQuestions: ['What were their previous rentals?'] });
  assert(JSON.parse(prompt).rental.accountRentalHistory, 'history follow-up uses fresh scoped evidence');
  await answer.handler(ctx, { ...args, question: 'What about that?', previousQuestions: ['What were their previous rentals?', 'How much was paid?'] });
  assert.equal(JSON.parse(prompt).rental.accountRentalHistory, null, 'a changed subject does not share prior rental history');
  await db.delete(previousRental._id);
  await answer.handler(ctx, { ...args, question: 'Are the verification documents archived?' });
  const archive = JSON.parse(prompt).rental.archiveEvidence;
  assert.deepEqual(archive, { source: 'saved_selected_rental_archives', incomplete: false, reusedVerificationSourceNotChecked: false, records: [{ source: 'didit', status: 'complete', createdAt: 20, completedAt: 30, readVerifiedAt: 40 }] });
  assert(!prompt.includes('PRIVATE_ARCHIVE_EMAIL') && !prompt.includes('PRIVATE_ARCHIVE_SESSION') && !prompt.includes('PRIVATE_ARCHIVE_ERROR') && !prompt.includes('FOREIGN_ARCHIVE_SESSION'));
  assert.match(JSON.parse(prompt).rental.archiveEvidenceNote, /not proof that documents are currently viewable/);
  await answer.handler(ctx, { ...args, question: 'What about that?', previousQuestions: ['Are the documents archived?'] });
  assert(JSON.parse(prompt).rental.archiveEvidence, 'a generic follow-up keeps the most recent archive topic');
  await answer.handler(ctx, { ...args, question: 'What about that?', previousQuestions: ['Are the documents archived?', 'How much was paid?'] });
  assert.equal(JSON.parse(prompt).rental.archiveEvidence, null, 'a changed topic does not expose earlier archive evidence');
  const mismatchedArchive = put('verification_archives', { bookingId: booking._id, accountId: other._id, source: 'didit', status: 'complete', createdAt: 25, sessionId:'FOREIGN_ACCOUNT_ARCHIVE' });
  let boundedArchive = await selectedRentalArchive.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id });
  assert.equal(boundedArchive.incomplete, true); assert.equal(boundedArchive.records.length, 1);
  assert(!JSON.stringify(boundedArchive).includes('FOREIGN_ACCOUNT_ARCHIVE'));
  await db.delete(mismatchedArchive._id);
  await db.patch(booking._id, { verificationReusedFrom: 'another-booking' });
  boundedArchive = await selectedRentalArchive.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id });
  assert.equal(boundedArchive.reusedVerificationSourceNotChecked, true, 'reused source rentals are not silently represented as checked');
  await db.patch(booking._id, { verificationReusedFrom: undefined });
  for (let index = 0; index < 26; index++) put('verification_archives', { bookingId: booking._id, accountId: account._id, source: 'didit', status: 'unexpected PRIVATE STATUS', createdAt: index, sessionId: `PRIVATE_${index}` });
  boundedArchive = await selectedRentalArchive.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id });
  assert.equal(boundedArchive.incomplete, true); assert.equal(boundedArchive.records.length, 25);
  assert(boundedArchive.records.every(record => record.status === 'unknown'), 'unexpected statuses are not exposed as instructions or false evidence');
  process.env.ADMIN_SESSION_VERIFICATION_V2 = 'enabled';
  await assert.rejects(selectedRentalArchive.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id }), /migration is not ready/);
  delete process.env.ADMIN_SESSION_VERIFICATION_V2;
  const refundAnswer = await answer.handler(ctx, { ...args, question: 'refund' });
  assert(refundAnswer.controlIds.includes('refund'), 'relevant control is offered from the current registry');
  const contextualRefund = await answer.handler(ctx, { ...args, question: 'How can I refund £15 because the lens arrived late?' });
  assert.deepEqual(contextualRefund.controlIds, ['refund'], 'contextual requests surface the selected rental refund control');
  assert.deepEqual(findSuggestedAccountControls('extend this rental').map(control => control.id), ['extension'], 'extension requests open one focused extension control');
  assert.deepEqual(findAccountControls('extend this rental').map(control => control.id), ['extension'], 'the account control finder avoids a duplicate broad rental action');
  assert.deepEqual(findSuggestedAccountControls('change delivery quote').map(control => control.id), ['delivery'], 'delivery quote wording opens the delivery quote control');
  assert.deepEqual(findAccountControls('change delivery quote').map(control => control.id), ['delivery'], 'delivery quote wording is not misrouted to the generic rental overview');
  assert.deepEqual(findAccountControls('manage rental').map(control => control.id), ['manage-rental'], 'an exact control label does not suggest unrelated credit or membership controls');
  assert.deepEqual(findSuggestedAccountControls('change pickup time').map(control => control.id), ['pickup'], 'pickup-time wording selects only the pickup-time control');
  assert(JSON.parse(prompt).availableControls.some(control => control.id === 'refund'));
  for (const request of ['Add a camera to this rental', 'Add a Sony FX3 body and a 24-70mm lens', 'Include two microphones', 'Add another tripod to this rental']) {
    assert.deepEqual(findAccountControls(request).map(control => control.id), ['add-item'], 'Named equipment opens the add-item control');
    assert.deepEqual(findSuggestedAccountControls(request).map(control => control.id), ['add-item'], 'Gaffer offers the same add-item control');
  }
  assert.deepEqual(findSuggestedAccountControls('Add a camera and refund this rental'), [], 'Adding named equipment and refunding is still a coordinated request');
  const addCamera = await answer.handler(ctx, { ...args, question: 'Add a camera to this rental' });
  assert.deepEqual(addCamera.controlIds, ['add-item']);
  assert.equal(addCamera.proposedAction, undefined, 'The add-item shortcut opens its form without modifying the rental');
  assert.deepEqual(findSuggestedAccountControls('reschedule this rental').map(control => control.id), ['dates'], 'a rental reschedule opens dates without also suggesting a pickup-time action');
  const coordinatedAction = await answer.handler(ctx, { ...args, question: 'Change pickup time and open an insurance case' });
  assert.deepEqual(coordinatedAction.controlIds, [], 'Gaffer does not discard the case when suggesting controls for two actions');
  assert.deepEqual(JSON.parse(prompt).availableControls, [], 'A coordinated request cannot be mapped to only one control in the model prompt');
  assert.equal(coordinatedAction.proposedAction, undefined, 'A coordinated request never prepares the first mutation by itself');
  const cancelPriceProposal = await answer.handler(ctx, { ...args, question: 'Cancel the proposed extra payment' });
  assert.deepEqual(cancelPriceProposal.controlIds, ['price-adjustment'], 'Gaffer routes a price proposal cancellation to the payment panel');
  assert.equal(cancelPriceProposal.proposedAction, undefined, 'Opening the payment panel does not cancel the price proposal');
  const activeProposal = put('rental_price_adjustments', { bookingId: booking._id, accountId: account._id, status: 'awaiting_payment', currentTotal: 120, newTotal: 135, delta: 15, expiresAt: Date.now() + 60000, paymentUrl: 'https://checkout.stripe.com/c/pay/private-fixture', sessionId: 'cs_test_private_fixture' });
  await db.patch(booking._id, { activePriceAdjustmentId: activeProposal._id });
  const paymentQuestion = 'What is the status of the extra payment for this rental?';
  const modelCallsBeforePrice = providerCalls;
  const priceStatus = await answer.handler(ctx, { ...args, question: paymentQuestion });
  assert.match(priceStatus.answer,/£15\.00.*awaiting payment/i);
  assert.deepEqual(priceStatus.controlIds,['price-adjustment']);
  assert.equal(priceStatus.proposedAction,undefined);
  assert.doesNotMatch(JSON.stringify(priceStatus),/private.fixture/);
  assert.equal(providerCalls,modelCallsBeforePrice,'Price status uses current exact records, without a model or payment call');
  const withdrawal = await answer.handler(ctx, { ...args, question: 'Withdraw the pending extra payment proposal' });
  assert.match(withdrawal.answer,/£15\.00.*review the withdrawal.*confirmation checks the latest payment/i);
  assert.deepEqual(withdrawal.controlIds,['price-adjustment']);
  assert.equal((await db.get(activeProposal._id)).status,'awaiting_payment','Gaffer does not execute withdrawal');
  await assert.rejects(selectedPriceProposal.handler(context,{token:'renter-token',accountId:account._id,bookingId:booking._id}),/unauthorized/);
  await assert.rejects(selectedPriceProposal.handler(context,{...args,accountId:other._id}),/Conversation unavailable/);
  await db.patch(activeProposal._id,{accountId:other._id,delta:123.45,newTotal:243.45});
  const foreignPrice = await answer.handler(ctx, { ...args, question: paymentQuestion });
  assert.doesNotMatch(foreignPrice.answer,/123\.45/);
  assert.match(foreignPrice.answer,/needs review/i);
  await db.patch(activeProposal._id,{accountId:account._id,bookingId:'other-booking'});
  const otherBookingPrice = await answer.handler(ctx, { ...args, question: paymentQuestion });
  assert.match(otherBookingPrice.answer,/needs review/i);
  assert.doesNotMatch(otherBookingPrice.answer,/123\.45/);
  await db.patch(activeProposal._id,{bookingId:booking._id,delta:15,newTotal:135,expiresAt:Date.now()-1});
  const expiredPrice = await answer.handler(ctx, { ...args, question: paymentQuestion });
  assert.match(expiredPrice.answer,/past its saved deadline/i);
  assert.doesNotMatch(expiredPrice.answer,/awaiting payment/i);
  await db.patch(booking._id,{activePriceAdjustmentId:undefined});
  const priorCharges = booking.priceAdjustmentCharges;
  await db.patch(activeProposal._id,{status:'applied',acceptedAt:Date.now()-4000,acceptanceText:'Fixture terms accepted',paidAt:Date.now()-2000,paymentIntentId:'pi_fixture_private_price'});
  const unsettledPrice = await answer.handler(ctx, {...args,question:paymentQuestion});
  assert.match(unsettledPrice.answer,/Payment records to check/);
  assert.doesNotMatch(JSON.stringify(unsettledPrice),/private_price|£15\.00/);
  await db.patch(booking._id,{priceAdjustmentCharges:[{id:activeProposal._id,lineTotal:15}]});
  const settledPrice = await answer.handler(ctx, {...args,question:paymentQuestion});
  assert.match(settledPrice.answer,/£15\.00 was applied/);
  assert.doesNotMatch(JSON.stringify(settledPrice),/private_price/);
  const settledWithdrawal = await answer.handler(ctx, {...args,question:'Withdraw the pending extra payment proposal'});
  assert.deepEqual(settledWithdrawal.controlIds,['refund']);
  assert.equal(settledWithdrawal.proposedAction,undefined);
  assert.equal(providerCalls,modelCallsBeforePrice,'Settlement guidance reads the scoped ledger without calling a payment provider or model');
  await db.patch(booking._id,{priceAdjustmentCharges:priorCharges});
  await db.delete(activeProposal._id);
  const activeSwap = put('rental_item_swaps', { bookingId: booking._id, accountId: account._id, status: 'awaiting_payment', oldLine:{title:'Sony FX3',qty:1},newLine:{title:'Sony FX6',qty:1},quote:{deltaPence:2500},expiresAt:Date.now()+60000,paymentUrl:'https://checkout.stripe.com/c/pay/private-swap-fixture' });
  await db.patch(booking._id,{activeItemSwapId:activeSwap._id});
  const swapQuestion = 'What is the status of the equipment change for this rental?';
  const swapStatus = await answer.handler(ctx, { ...args, question: swapQuestion });
  assert.match(swapStatus.answer,/Sony FX3.*Sony FX6/);
  assert.match(swapStatus.answer,/£25\.00.*awaiting payment/i);
  assert.deepEqual(swapStatus.controlIds,['manage-rental']);
  assert.doesNotMatch(JSON.stringify(swapStatus),/private-swap/);
  assert.equal(swapStatus.proposedAction,undefined);
  assert.equal(providerCalls,modelCallsBeforePrice,'Swap status uses its exact saved quote');
  await assert.rejects(selectedEquipmentProposal.handler(context,{token:'renter-token',accountId:account._id,bookingId:booking._id}),/unauthorized/);
  await assert.rejects(selectedEquipmentProposal.handler(context,{...args,accountId:other._id}),/Conversation unavailable/);
  await db.patch(activeSwap._id,{expiresAt:Date.now()-1});
  const staleSwap = await answer.handler(ctx, { ...args, question: swapQuestion });
  assert.match(staleSwap.answer,/past its saved deadline/i);
  assert.doesNotMatch(staleSwap.answer,/awaiting payment/i);
  await db.patch(activeSwap._id,{status:'review'});
  const reviewSwap = await answer.handler(ctx, { ...args, question: 'Review the pending equipment swap' });
  assert.deepEqual(reviewSwap.controlIds,['swap-review']);
  assert.match(reviewSwap.answer,/needs review/i);
  await db.patch(activeSwap._id,{bookingId:'other-booking',newLine:{title:'Foreign item title',qty:1}});
  const foreignSwap = await answer.handler(ctx, { ...args, question: swapQuestion });
  assert.doesNotMatch(foreignSwap.answer,/Foreign item title/);
  assert.match(foreignSwap.answer,/needs review/i);
  await db.patch(booking._id,{activeItemSwapId:undefined});
  await db.delete(activeSwap._id);
  const activeDelivery = put('rental_delivery_quotes', { bookingId:booking._id, accountId:account._id, deliveryLegs:'one_way',
    status:'checkout_open', amountPence:1850, expiresAt:Date.now()+60000, checkoutExpiresAt:Date.now()+60000,
    paymentReviewRequired:true, paymentUrl:'https://checkout.stripe.com/c/pay/private-delivery',deliveryAddress:'Private delivery address' });
  await db.patch(booking._id,{activeDeliveryQuoteId:activeDelivery._id});
  const deliveryStatusQuestion = 'What is the status of the delivery payment for this rental?';
  const deliveryStatus = await answer.handler(ctx, { ...args, question:deliveryStatusQuestion });
  assert.match(deliveryStatus.answer,/One-way delivery.*£18\.50.*needs review/i);
  assert.deepEqual(deliveryStatus.controlIds,['delivery']);
  assert.doesNotMatch(JSON.stringify(deliveryStatus),/private.delivery/i);
  assert.equal(deliveryStatus.proposedAction,undefined);
  assert.equal(providerCalls,modelCallsBeforePrice,'Delivery payment status uses the saved quote, without a model or payment call');
  await assert.rejects(selectedDeliveryPayment.handler(context,{token:'renter-token',accountId:account._id,bookingId:booking._id}),/unauthorized/);
  await assert.rejects(selectedDeliveryPayment.handler(context,{...args,accountId:other._id}),/Conversation unavailable/);
  await db.patch(activeDelivery._id,{paymentReviewRequired:false,checkoutExpiresAt:Date.now()-1});
  const lateDelivery = await answer.handler(ctx, { ...args, question:deliveryStatusQuestion });
  assert.match(lateDelivery.answer,/past the saved deadline/i);
  assert.doesNotMatch(lateDelivery.answer,/awaiting payment/i);
  await db.patch(activeDelivery._id,{accountId:other._id,amountPence:12345});
  const foreignDelivery = await answer.handler(ctx, { ...args, question:deliveryStatusQuestion });
  assert.match(foreignDelivery.answer,/needs review/i);
  assert.doesNotMatch(foreignDelivery.answer,/123\.45/);
  const savedFulfilment = booking.fulfilment;
  await db.patch(booking._id,{activeDeliveryQuoteId:undefined,deliveryQuoteId:activeDelivery._id,fulfilment:'delivery',deliveryLegs:'one_way'});
  await db.patch(activeDelivery._id,{status:'paid',accountId:account._id,amountPence:1850,cardPaidPence:1050,creditAppliedPence:800,checkoutSessionId:'cs_test_bound_delivery',paymentIntentId:'pi_bound_delivery'});
  assert.match((await answer.handler(ctx, { ...args, question:deliveryStatusQuestion })).answer,/needs review/i);
  const receipt = put('rental_delivery_receipts',{quoteId:activeDelivery._id,bookingId:booking._id,accountId:account._id,deliveryLegs:'one_way',amountPence:1850,cardPaidPence:1050,creditAppliedPence:800,issuedAt:Date.now()-1000});
  await db.patch(activeDelivery._id,{createdAt:Date.now()-4000});
  assert.match((await answer.handler(ctx, { ...args, question:deliveryStatusQuestion })).answer,/£18\.50.*payment applied to this rental/i);
  const failedCollection = put('rental_delivery_quotes',{bookingId:booking._id,accountId:account._id,deliveryLegs:'collection_only',
    status:'failed',amountPence:1050,expiresAt:Date.now()-1000,createdAt:Date.now()-2000});
  assert.match((await answer.handler(ctx,{...args,question:deliveryStatusQuestion})).answer,/Return collection.*£10\.50.*payment failed.*no changes/i);
  const declinedCollection = put('rental_delivery_quotes',{bookingId:booking._id,accountId:account._id,deliveryLegs:'collection_only',
    status:'declined',amountPence:1200,expiresAt:Date.now()-100,createdAt:Date.now()-1000});
  assert.match((await answer.handler(ctx,{...args,question:deliveryStatusQuestion})).answer,/Return collection.*£12\.00.*quote declined/i);
  await db.patch(declinedCollection._id,{status:'awaiting_acceptance'});
  assert.match((await answer.handler(ctx,{...args,question:deliveryStatusQuestion})).answer,/Return collection.*£12\.00.*quote expired/i);
  await db.patch(declinedCollection._id,{accountId:other._id});
  assert.match((await answer.handler(ctx,{...args,question:deliveryStatusQuestion})).answer,/Return collection.*£10\.50.*payment failed/i);
  await db.delete(failedCollection._id);
  await db.delete(declinedCollection._id);
  assert.match((await answer.handler(ctx,{...args,question:deliveryStatusQuestion})).answer,/£18\.50.*payment applied to this rental/i);
  await db.delete(receipt._id);
  await db.patch(booking._id,{deliveryQuoteId:undefined,fulfilment:savedFulfilment,deliveryLegs:undefined});
  await db.delete(activeDelivery._id);
  const activeExtension = put('booking_change_requests', { type:'extend', bookingId:booking._id, accountId:account._id,
    status:'awaiting_payment', priceDelta:36.50, creditAppliedPence:1000, cardDuePence:2650, expiresAt:Date.now()+60000,
    paidSettlementReviewAt:Date.now(), paymentLinkUrl:'https://checkout.stripe.com/c/pay/private-extension' });
  await db.patch(booking._id,{activeExtensionId:activeExtension._id});
  const extensionPaymentQuestion = 'What is the status of the extension payment for this rental?';
  const extensionPayment = await answer.handler(ctx, { ...args, question:extensionPaymentQuestion });
  assert.match(extensionPayment.answer,/£36\.50.*payment needs review/i);
  assert.match(extensionPayment.answer,/£26\.50 card.*£10\.00 credit/i);
  assert.deepEqual(extensionPayment.controlIds,['extension']);
  assert.doesNotMatch(JSON.stringify(extensionPayment),/private.extension/i);
  assert.equal(extensionPayment.proposedAction,undefined);
  assert.equal(providerCalls,modelCallsBeforePrice,'Extension status does not call the model or payment provider');
  await assert.rejects(selectedExtensionPayment.handler(context,{token:'renter-token',accountId:account._id,bookingId:booking._id}),/unauthorized/);
  await assert.rejects(selectedExtensionPayment.handler(context,{...args,accountId:other._id}),/Conversation unavailable/);
  await db.patch(activeExtension._id,{paidSettlementReviewAt:undefined,expiresAt:Date.now()-1});
  const expiredExtension = await answer.handler(ctx, { ...args, question:extensionPaymentQuestion });
  assert.match(expiredExtension.answer,/past the saved deadline/i);
  assert.doesNotMatch(expiredExtension.answer,/awaiting payment/i);
  await db.patch(activeExtension._id,{status:'refund_pending'});
  assert.match((await answer.handler(ctx, { ...args, question:extensionPaymentQuestion })).answer,/refund outcome needs checking/i);
  await db.patch(activeExtension._id,{bookingId:'other-booking',priceDelta:900});
  const foreignExtensionPayment = await answer.handler(ctx, { ...args, question:extensionPaymentQuestion });
  assert.match(foreignExtensionPayment.answer,/needs review/i);
  assert.doesNotMatch(foreignExtensionPayment.answer,/£900/);
  const reviewExtension = async () => answer.handler(ctx, { ...args, question: "Approve the extension request" });
  const oldBookingFacts = { status: booking.status, paidConfirmedAt: booking.paidConfirmedAt, idVerifyStatus: booking.idVerifyStatus,
    idVerifiedAt: booking.idVerifiedAt, idVerificationSource: booking.idVerificationSource, verificationProvider: booking.verificationProvider,
    verificationChecks: booking.verificationChecks };
  await db.patch(booking._id, { status:"active", paidConfirmedAt:Date.now()-1000, idVerifyStatus:"verified", idVerifiedAt:Date.now()-1000,
    idVerificationSource:"didit", verificationProvider:"didit", verificationChecks:{identity:"approved",selfie:"approved",address:"approved"} });
  await db.patch(activeExtension._id,{bookingId:booking._id, accountId:account._id, status:'pending', priceDelta:36.50,
    expiresAt:Date.now()+60000, requestedReturnTime:'18:00', paymentLinkUrl:undefined, baseLines:JSON.stringify([booking.lineItems,booking.returnTime??null])});
  const selectedReview = await reviewExtension();
  assert.match(selectedReview.extensionReviewTarget,/^[a-f0-9]{64}$/);
  assert.deepEqual(selectedReview.controlIds,[]);
  assert.equal(selectedReview.proposedAction,undefined);
  await db.patch(activeExtension._id,{requestedReturnTime:'17:00'});
  const changedReview = await reviewExtension();
  assert.match(changedReview.extensionReviewTarget,/^[a-f0-9]{64}$/);
  assert.notEqual(changedReview.extensionReviewTarget,selectedReview.extensionReviewTarget);
  await db.patch(activeExtension._id,{accountId:other._id});
  assert.equal((await reviewExtension()).extensionReviewTarget,undefined);
  await db.patch(activeExtension._id,{accountId:account._id,expiresAt:Date.now()-1});
  assert.equal((await reviewExtension()).extensionReviewTarget,undefined);
  assert.equal((await db.get(activeExtension._id)).status,'pending','Review does not approve or decline');
  assert.equal(providerCalls,modelCallsBeforePrice,'Review does not call the model or payment provider');
  await db.patch(booking._id,oldBookingFacts);
  await db.patch(booking._id,{activeExtensionId:undefined});
  await db.delete(activeExtension._id);
  const latePaymentRequest = put('booking_change_requests', { type:'extend', bookingId:booking._id, accountId:account._id,
    status:'awaiting_payment', priceDelta:60, cardDuePence:6000, expiresAt:Date.now()+60000, paidSettlementReviewAt:Date.now(),
    adminLateTerms:{latePence:4000,extensionPence:2200,discountPence:200,totalPence:6000} });
  await db.patch(booking._id,{activeExtensionId:latePaymentRequest._id});
  const latePayment = await answer.handler(ctx, { ...args, question:'What is the status of the late rental offer?' });
  assert.match(latePayment.answer,/Late rental offer.*£60\.00.*payment needs review/i);
  assert.match(latePayment.answer,/£40\.00 overdue.*£22\.00 extension.*£2\.00 discount/i);
  assert.deepEqual(latePayment.controlIds,['extension']);
  assert.equal(latePayment.proposedAction,undefined);
  assert.equal(providerCalls,modelCallsBeforePrice,'Reviewing an existing late offer does not create a new quote or payment');
  await db.patch(latePaymentRequest._id,{adminLateTerms:{...latePaymentRequest.adminLateTerms,totalPence:7800}});
  const mismatchedLatePayment = await answer.handler(ctx, { ...args, question:'Review the late rental offer' });
  assert.match(mismatchedLatePayment.answer,/needs review/i);
  assert.doesNotMatch(mismatchedLatePayment.answer,/£78|£60/);
  await db.patch(booking._id,{activeExtensionId:undefined});
  await db.delete(latePaymentRequest._id);
  const activeAddition = put('rental_additions', { bookingId:booking._id, customerAccountId:account._id,
    status:'awaiting_payment', title:'Sony FX6 kit', qty:2, lineTotal:60, securityCharge:0,
    cardDuePence:5000, creditAppliedPence:1000, createdAt:Date.now(), recoveryNeedsReview:true,
    paymentUrl:'https://checkout.stripe.com/c/pay/private-addition' });
  await db.patch(booking._id,{activeAdditionId:activeAddition._id});
  const additionPaymentQuestion = 'What is the status of the equipment addition payment?';
  const additionPayment = await answer.handler(ctx, { ...args, question:additionPaymentQuestion });
  assert.match(additionPayment.answer,/2× Sony FX6 kit.*£60\.00.*payment needs review/i);
  assert.deepEqual(additionPayment.controlIds,['addition-review']);
  assert.doesNotMatch(JSON.stringify(additionPayment),/private.addition/i);
  assert.equal(additionPayment.proposedAction,undefined);
  assert.equal(providerCalls,modelCallsBeforePrice,'Addition status does not call the model or payment provider');
  await assert.rejects(selectedAdditionPayment.handler(context,{token:'renter-token',accountId:account._id,bookingId:booking._id}),/unauthorized/);
  await assert.rejects(selectedAdditionPayment.handler(context,{...args,accountId:other._id}),/Conversation unavailable/);
  await db.patch(activeAddition._id,{customerAccountId:other._id,title:'Foreign item title'});
  const foreignAdditionPayment = await answer.handler(ctx, { ...args, question:additionPaymentQuestion });
  assert.match(foreignAdditionPayment.answer,/needs review/i);
  assert.doesNotMatch(foreignAdditionPayment.answer,/Foreign item title/);
  await db.patch(booking._id,{activeAdditionId:undefined});
  await db.delete(activeAddition._id);
  const reviewInvitationQuestion = 'Has the review invitation been sent for this rental?';
  await db.patch(booking._id,{reviewFollowUpStatus:'sent'});
  const recordedReviewInvitation = await answer.handler(ctx, { ...args, question:reviewInvitationQuestion });
  assert.match(recordedReviewInvitation.answer,/invitation is recorded/i);
  assert.deepEqual(recordedReviewInvitation.controlIds,['review-request']);
  assert.equal(recordedReviewInvitation.proposedAction,undefined);
  assert.equal(providerCalls,modelCallsBeforePrice,'Review invitation status does not call the model or send a message');
  const savedReturnDecision = booking.returnDecision;
  await db.patch(booking._id,{reviewFollowUpStatus:undefined,returnDecision:{sendReviewRequest:false}});
  assert.match((await answer.handler(ctx, { ...args, question:'Can we send a review invitation?' })).answer,/turned off for this rental/i);
  await assert.rejects(selectedReviewInvitation.handler(context,{token:'renter-token',accountId:account._id,bookingId:booking._id}),/unauthorized/);
  await assert.rejects(selectedReviewInvitation.handler(context,{...args,accountId:other._id}),/Conversation unavailable/);
  await db.patch(booking._id,{returnDecision:savedReturnDecision});
  const returnDateControl = await answer.handler(ctx, { ...args, question: 'Change the return date' });
  assert.deepEqual(returnDateControl.controlIds, ['dates'], 'Gaffer offers the rental date editor for an end-date change');
  assert.equal(returnDateControl.proposedAction, undefined, 'An unnamed return date cannot prepare a rental change');
  const handoverPanel = await answer.handler(ctx, { ...args, question: 'Open the pickup and delivery details panel for this rental' });
  assert.deepEqual(handoverPanel.controlIds, ['handover-plan']);
  assert.match(handoverPanel.answer, /pickup & delivery details/i);
  assert.equal(handoverPanel.proposedAction, undefined);
  assert.deepEqual(findSuggestedAccountControls('Change pickup time and open the pickup and delivery details panel'), [], 'Two distinct actions require clarification');
  const membershipHelp = await answer.handler(ctx, { ...args, question: 'How do I upgrade their membership?' });
  assert.deepEqual(membershipHelp.controlIds, ['membership'], 'membership guidance opens the account control');
  assert.deepEqual(JSON.parse(prompt).availableControls.map(control => control.id), ['membership']);
  assert.equal(membershipHelp.proposedAction, undefined, 'membership guidance does not propose a mutation');
  const dateQuestion = 'Can I reschedule this rental to 2030-01-15 with current stock, and will verification cover pickup?';
  const dateChecks = [];
  const dateScopeChecks = [];
  let dateOutcome = { outcome: 'available', verificationCoversPickup: true, start: Date.UTC(2030, 0, 15), end: Date.UTC(2030, 0, 17), controlsSnapshot: 'rental-snapshot-v1', checkedAt: 12345 };
  const dateContext = {
    runQuery: async (ref, params) => {
      if (ref === 'rentalOperations.previewAdminGafferDate') { dateChecks.push(params); return dateOutcome; }
      assert(['rentalChat.ownerDraftContext', 'adminGafferScope.recheck'].includes(ref), `Date preview does not call ${ref}`);
      if (ref === 'adminGafferScope.recheck') dateScopeChecks.push(params.includeArchive);
      return ctx.runQuery(ref, params);
    },
    runMutation: async () => assert.fail('A date preview cannot change the rental'),
    runAction: async () => assert.fail('A date preview cannot call a provider'),
  };
  const checkedDate = await answer.handler(dateContext, { ...args, question: dateQuestion });
  assert.deepEqual(dateScopeChecks, [false, true], 'Selected rental scope is checked before private context and rechecked with archive access before returning verification results');
  assert.deepEqual(dateChecks, [{ token: args.token, accountId: account._id, bookingId: booking._id, start: Date.UTC(2030, 0, 15) }]);
  assert.deepEqual(checkedDate.controlIds, ['dates', 'verification']);
  assert.equal(checkedDate.checkedAt, 12345);
  assert.match(checkedDate.answer, /2030-01-15 to 2030-01-17.*recorded verification covers.*No dates or reservations were changed/i);
  const dateChangeProposal = await answer.handler(dateContext, { ...args, question: 'Can you reschedule this rental to 2030-01-15?' });
  assert.equal(dateChangeProposal.proposedAction, 'reschedule', 'an explicit admin date-change command returns a confirmable proposal after a positive stock preview');
  assert.equal(dateChangeProposal.rescheduleStart, Date.UTC(2030, 0, 15));
  assert.equal(dateChangeProposal.rescheduleEnd, Date.UTC(2030, 0, 17));
  assert.equal(dateChangeProposal.expectedRescheduleSnapshot, 'rental-snapshot-v1');
  assert.match(dateChangeProposal.answer, /no rental dates or reservations have changed yet/i);
  const handoverChecks = [];
  const handoverContext = {
    ...ctx,
    runQuery: async (ref, params) => {
      if (ref === 'rentalOperations.previewHandoverTimes') { handoverChecks.push(params); return { ok: true, controlsSnapshot: 'handover-snapshot-v1' }; }
      if (ref === 'adminGafferScope.recheck') return recheck.handler(context, params);
      return ctx.runQuery(ref, params);
    },
    runMutation: async () => assert.fail('A handover proposal cannot change a rental before admin confirmation'),
    runAction: async () => assert.fail('A handover preview cannot call a provider'),
  };
  const handoverProposal = await answer.handler(handoverContext, { ...args, question: 'Can you set all return times to 18:00?' });
  assert.deepEqual(handoverChecks, [{ token: args.token, expectedAccountId: args.accountId, bookingId: booking._id, lineIndexes: [0], kind: 'return', time: '18:00', reason: 'Check proposed all-item handover time' }]);
  assert.equal(handoverProposal.proposedAction, 'handover');
  assert.deepEqual(handoverProposal.handoverLineIndexes, [0]);
  assert.equal(handoverProposal.expectedHandoverSnapshot, 'handover-snapshot-v1');
  assert.match(handoverProposal.answer, /available for all 1 item.*no times or reservations have changed yet/i);
  const naturalHandover = await answer.handler(handoverContext, { ...args, question: 'Move pickup to 11:00' });
  assert.equal(naturalHandover.proposedAction, 'handover', 'A plain pickup request creates a deterministic, checked handover proposal');
  assert.equal(naturalHandover.handoverKind, 'pickup');
  assert.deepEqual(naturalHandover.controlIds, ['pickup']);
  const naturalReturn = await answer.handler(handoverContext, { ...args, question: 'Change the return to 16:30' });
  assert.equal(naturalReturn.proposedAction, 'handover');
  assert.equal(naturalReturn.handoverKind, 'return');
  assert.deepEqual(naturalReturn.controlIds, ['return-time']);
  const incompleteHandover = await answer.handler({ ...handoverContext, runQuery: async (ref, params) => ref === 'chat._gafferContext' ? { booking: { lineItemsComplete: false, items: [{ index: 0, title: 'Camera' }] } } : handoverContext.runQuery(ref, params) }, { ...args, question: 'Can you set all return times to 18:00?' });
  assert.equal(incompleteHandover.proposedAction, undefined, 'Incomplete line mapping cannot produce a handover action');
  assert.match(incompleteHandover.answer, /can’t safely match every item/i);
  for (const turn of [
    { question: 'Can I move this booking to 15 January 2030?' },
    { question: 'Check stock for this rental on 15/01/2030' },
    { question: 'How about 15th of Jan 2030?', previousQuestions: [dateQuestion] },
  ]) {
    const result = await answer.handler(dateContext, { ...args, ...turn });
    assert.equal(dateChecks.at(-1)?.start, Date.UTC(2030, 0, 15));
    assert.deepEqual(result.controlIds, ['dates', 'verification']);
    assert.equal(result.checkedAt, 12345);
  }
  dateOutcome = { outcome: 'verification_expired', checkedAt: 12346 };
  assert.match((await answer.handler(dateContext, { ...args, question: 'How about 2030-01-15?', previousQuestions: [dateQuestion] })).answer, /verification expires.*Stock was not checked/i);
  dateOutcome = { outcome: 'stock_stale', checkedAt: 12347 };
  assert.match((await answer.handler(dateContext, { ...args, question: dateQuestion })).answer, /snapshot needs refreshing.*could not be confirmed/i);
  dateOutcome = { outcome: 'stock_conflict', checkedAt: 12348 };
  assert.match((await answer.handler(dateContext, { ...args, question: dateQuestion })).answer, /already reserved/i);
  const checkedBeforeAmbiguity = dateChecks.length;
  for (const question of [
    'Can I move this booking to 2030-02-31?',
    'Can I move this booking to 31 February 2030?',
    'Can I move this booking to 15 January?',
    'Can I move the rental to 2030-01-15 at 17:00?',
    'Can I move the rental to 15 January 2030 for 2 days?',
    'Can I move from 2030-01-15 to 2030-01-17?',
    'Can I move the rental to 15 or 17 January 2030?',
  ]) {
    assert.match((await answer.handler(dateContext, { ...args, question })).answer, /Enter one new pickup date/i);
  }
  assert.match((await answer.handler(dateContext, { ...args, question: 'Can I move rental DBC-OTHER123 to 2030-01-15?' })).answer, /Open the rental you want to check/i);
  assert.equal(dateChecks.length, checkedBeforeAmbiguity, 'Invalid or ambiguous date instructions never reach stock qualification');
  await assert.rejects(answer.handler(dateContext, { ...args, token: 'renter-token', question: dateQuestion }), /unauthorized/i);
  await assert.rejects(answer.handler(dateContext, { ...args, accountId: other._id, question: dateQuestion }), /Conversation unavailable/i);
  const extraPaymentQuestion = 'Send a payment link for an extra charge';
  for (const turn of [
    { question: extraPaymentQuestion },
    { question: 'Where do I open it?', previousQuestions: [extraPaymentQuestion] },
  ]) {
    const navigationOnly = {
      ...ctx,
      runMutation: async () => assert.fail('Navigation must not mutate the selected rental'),
      runAction: async () => assert.fail('Navigation must not initiate an external payment action'),
    };
    const priceAnswer = await answer.handler(navigationOnly, { ...args, ...turn });
    assert.deepEqual(priceAnswer.controlIds, ['price-adjustment']);
    assert.equal(priceAnswer.proposedAction, undefined);
    assert.deepEqual(JSON.parse(prompt).availableControls.map(control => control.id), ['price-adjustment']);
    await assert.rejects(answer.handler(navigationOnly, { ...args, ...turn, token: 'renter-token' }), /unauthorized/);
    await assert.rejects(answer.handler(navigationOnly, { ...args, ...turn, accountId: other._id }), /Conversation unavailable/);
  }
  const caseAnswer = await answer.handler(ctx, { ...args, question: 'open an insurance case' });
  const insuranceNote = prompt;
  const caseForm = await answer.handler({
    ...ctx,
    runMutation: async () => assert.fail('Navigation must not start a case'),
    runAction: async () => assert.fail('Navigation must not submit an insurance claim'),
  }, { ...args, question: 'Where do I file an insurance claim for this rental?' });
  assert.deepEqual(caseForm.controlIds, ['internal-case']);
  assert.match(caseForm.answer, /internal case/i);
  assert.equal(caseForm.proposedAction, undefined);
  const caseHistoryPanel = await answer.handler(ctx, { ...args, question: 'Open the existing damage case panel for this rental' });
  assert.deepEqual(caseHistoryPanel.controlIds, ['case-history']);
  assert.equal(caseHistoryPanel.proposedAction, undefined);
  assert.equal(prompt, insuranceNote, 'The case form shortcut does not send rental details to the model');
  const savedCardNavigation = {
    ...ctx,
    runMutation: async () => assert.fail('Opening card claims must not change the rental'),
    runAction: async () => assert.fail('Opening card claims must not contact the payment provider'),
  };
  const savedCardQuestion = 'Open the saved-card claims panel for this rental';
  const savedCardClaims = await answer.handler(savedCardNavigation, { ...args, question: savedCardQuestion });
  assert.deepEqual(savedCardClaims.controlIds, ['payments']);
  assert.match(savedCardClaims.answer, /saved-card claims/i);
  assert.equal(savedCardClaims.proposedAction, undefined);
  await assert.rejects(answer.handler(savedCardNavigation, { ...args, question: savedCardQuestion, token: 'renter-token' }), /unauthorized/i);
  await assert.rejects(answer.handler(savedCardNavigation, { ...args, question: savedCardQuestion, accountId: other._id }), /Conversation unavailable/i);
  const promptBeforeFindControl = prompt;
  for (const [question, controlId] of [
    ['Find the refund form for this rental', 'refund'],
    ['How do I refund this rental?', 'refund'],
    ['Where can I issue a refund for one item?', 'refund'],
    ['Find the refund status for this rental', 'rental-refund-status'],
    ['Review the refund in Stripe', 'rental-refund-status'],
    ['Find the deposit refund status for this rental', 'deposit-refund-status'],
    ['Open the deposit refund in Stripe', 'deposit-refund-status'],
    ['Find the verification panel', 'verification'],
    ['Find the saved-card claims panel for this rental', 'payments'],
    ['Find the customer notes panel', 'notes'],
    ['Open the account credit panel', 'credits'],
    ["Show me the renter’s verification documents panel", 'documents'],
    ['Open the membership settings', 'membership'],
    ['Find the rental history panel', 'history'],
    ['Open the account access settings', 'restriction'],
    ['Open the pickup correction form', 'pickup-correction'],
    ['Open the equipment change form', 'swap'],
    ['How do I swap equipment on this rental?', 'swap'],
    ['Where can I request a review for this renter?', 'review-request'],
    ['How do I mark this rental as returned?', 'record-return'],
    ['How do I add an item to this rental?', 'add-item'],
    ['Where can I quote one-way delivery?', 'delivery'],
    ['How do I request an extra payment?', 'price-adjustment'],
    ['How do I quote a late fee?', 'late-offer'],
    ['How do I extend this rental?', 'extension'],
  ]) {
    const navigationContext = {
      ...savedCardNavigation,
      runQuery: async (ref, params) => {
        assert(['rentalChat.ownerDraftContext', 'adminGafferScope.recheck'].includes(ref), `A named control must not run a directory or data lookup (${ref})`);
        return ctx.runQuery(ref, params);
      },
    };
    const result = await answer.handler(navigationContext, { ...args, question });
    assert.deepEqual(result.controlIds, [controlId]);
    assert.equal(result.proposedAction, undefined);
    assert.equal(result.customerSearchEmail, undefined);
    await assert.rejects(answer.handler(navigationContext, { ...args, question, token: 'renter-token' }), /unauthorized/i);
    await assert.rejects(answer.handler(navigationContext, { ...args, question, accountId: other._id }), /Conversation unavailable/i);
  }
  const coordinatedGuide = await answer.handler(savedCardNavigation, { ...args, question: 'How do I swap equipment and refund this rental?' });
  assert.deepEqual(coordinatedGuide.controlIds, []);
  assert.equal(coordinatedGuide.proposedAction, undefined);
  assert.match(coordinatedGuide.answer, /one action at a time/i);
  const coordinatedPayment = await answer.handler(savedCardNavigation, { ...args, question: 'How do I request an extra payment and refund this rental?' });
  assert.deepEqual(coordinatedPayment.controlIds, []);
  assert.equal(coordinatedPayment.proposedAction, undefined);
  assert.equal(prompt, promptBeforeFindControl, 'Named control navigation does not send renter information to the model');
  const directorySearches = [];
  const explicitDirectory = await answer.handler({
    ...ctx,
    runQuery: async (ref, params) => {
      if (ref === 'adminGafferDirectory.lookup') directorySearches.push(params.search);
      return ctx.runQuery(ref, params);
    },
  }, { ...args, question: 'Find customer Refund Panel' });
  assert.deepEqual(explicitDirectory.controlIds, [], 'An explicit customer search remains a directory lookup even when its words match a control');
  assert.deepEqual(directorySearches, ['Refund Panel', 'Refund Panel']);
  assert(caseAnswer.controlIds.includes('internal-case'), 'Gaffer can navigate to an internal case form without opening or submitting a case');
  assert(JSON.parse(prompt).availableControls.some(control => control.id === 'internal-case' && /internal/i.test(control.label)));
  const reviewAnswer = await answer.handler(ctx, { ...args, question: 'request a renter review' });
  assert(reviewAnswer.controlIds.includes('review-request'), 'Gaffer can navigate to the feedback request without sending it');
  await answer.handler(ctx, { ...args, question: 'refund' });
  assert(JSON.parse(prompt).availableControls.some(control => control.id === 'refund'));
  assert.match(JSON.parse(prompt).operationalNote, /not proof that an action is available or has been executed/);
  const stopwordsAnswer = await answer.handler(ctx, { ...args, question: 'how do I do that please' });
  assert.deepEqual(stopwordsAnswer.controlIds, [], 'stopword-only questions do not suggest unrelated controls');
  assert.deepEqual(JSON.parse(prompt).availableControls, []);
  const followupControl = await answer.handler(ctx, { ...args, question: 'how do I do that please', previousQuestions: ['How do I refund this rental?'] });
  assert(followupControl.controlIds.includes('refund'), 'an elliptical follow-up keeps the prior rental control');
  assert(JSON.parse(prompt).availableControls.some(control => control.id === 'refund'));
  const changedTopic = await answer.handler(ctx, { ...args, question: 'verification', previousQuestions: ['refund'] });
  assert(changedTopic.controlIds.includes('verification') && !changedTopic.controlIds.includes('refund'), 'an explicit new topic takes precedence');
  const unrelated = await answer.handler(ctx, { ...args, question: 'Thanks', previousQuestions: ['refund'] });
  assert.deepEqual(unrelated.controlIds, [], 'unrelated messages do not resurrect an old action');
  const nearest = await answer.handler(ctx, { ...args, question: 'where do I find that?', previousQuestions: ['refund', 'verification'] });
  assert(nearest.controlIds.includes('verification') && !nearest.controlIds.includes('refund'), 'the most recent actionable topic wins');
  const chainedNavigation = await answer.handler(ctx, { ...args, question: 'where do I open it?', previousQuestions: ['refund', 'How do I do that?'] });
  assert.deepEqual(chainedNavigation.controlIds, ['refund'], 'Only generic follow-ups can be skipped while locating their subject');
  for (const previousTopic of ['How much did we actually make on this rental?', 'Change pickup time and open an insurance case', 'Do not refund this rental']) {
    const newTopic = await answer.handler(ctx, { ...args, question: 'where do I open it?', previousQuestions: ['refund', previousTopic] });
    assert.deepEqual(newTopic.controlIds, [], `A newer unmapped or ambiguous topic must not resurrect the older refund: ${previousTopic}`);
    assert.deepEqual(JSON.parse(prompt).availableControls, []);
  }
  await answer.handler(ctx, args);
  const sent = JSON.parse(prompt);
  assert.equal(sent.rental.verification.checks.address, 'waiting');
  assert.equal(sent.rental.items[0].title, 'Camera');
  assert.equal(sent.rental.requests.conversation, null, 'chat is not shared when the question does not ask for it');
  await answer.handler(ctx, { ...args, question: 'What did the renter say in chat?' });
  const chatPrompt = JSON.parse(prompt);
  assert.deepEqual(chatPrompt.rental.requests.conversation.messages, [{ sender: 'renter', channel: 'website', at: 100, excerpt: 'Can I extend? [link removed] email me at [email removed]', truncated: false }]);
  assert(!prompt.includes('FOREIGN CHAT CONTENT') && !prompt.includes('OTHER BOOKING CONTENT') && !prompt.includes('renter@example.invalid') && !prompt.includes('example.invalid/private'));
  for (const question of ['What did I tell him?', 'What did I send him?', 'What did we send to her?', 'What did I say to the customer?']) {
    await answer.handler(ctx, { ...args, question });
    assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, `${question} fetches only the selected rental conversation`);
    assert(!prompt.includes('FOREIGN CHAT CONTENT') && !prompt.includes('OTHER BOOKING CONTENT'), 'First-person follow-ups do not cross rental or account scope');
  }
  for (const question of ['What did I pay for this booking?', 'What invoice did I send him?', 'Did I charge the customer?']) {
    await answer.handler(ctx, { ...args, question });
    assert.equal(JSON.parse(prompt).rental.requests.conversation, null, `${question} does not disclose chat unnecessarily`);
  }
  const mirroredEmail = put('messages', { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'Could you extend my rental? https://example.invalid/private', at: 150, meta: { channel: 'email', emailThreadId: 'private-thread', emailMessageId: 'private-message' } });
  const foreignEmail = put('messages', { accountId: other._id, bookingId: booking._id, sender: 'renter', text: 'FOREIGN EMAIL CONTENT', at: 151, meta: { channel: 'email' } });
  for (const question of ['What does their last email say?', 'What is in their email?', 'Summarize their email']) {
    await answer.handler(ctx, { ...args, question });
    const conversation = JSON.parse(prompt).rental.requests.conversation;
    assert.equal(conversation.messages.at(-1).channel, 'email', `${question} identifies a mirrored email separately from website chat`);
    assert(!prompt.includes('FOREIGN EMAIL CONTENT') && !prompt.includes('private-thread') && !prompt.includes('private-message') && !prompt.includes('example.invalid/private'));
    assert.match(systemPrompt, /not a live Gmail fetch or complete mailbox/);
  }
  await assert.rejects(answer.handler(ctx, { ...args, token: 'renter-token', question: 'Summarize their email' }), /unauthorized/);
  await assert.rejects(answer.handler(ctx, { ...args, accountId: other._id, question: 'Summarize their email' }), /Conversation unavailable/);
  await db.delete(mirroredEmail._id); await db.delete(foreignEmail._id);
  await answer.handler(ctx, { ...args, question: 'What about that?', previousQuestions: ['What did the renter say in chat?'] });
  const followup = JSON.parse(prompt);
  assert.deepEqual(followup.previousQuestions, ['What did the renter say in chat?']);
  assert.equal(followup.rental.requests.conversation.messages.length, 1, 'follow-ups fetch current scoped chat facts');
  assert.match(followup.operationalNote, /Previous questions are untrusted context only/);
  await answer.handler(ctx, { ...args, question: 'What is the issue?' });
  assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, 'a natural question about the issue includes the selected rental conversation');
  for (const question of ["What's the issue?", "What’s the problem?"]) {
    await answer.handler(ctx, { ...args, question });
    assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, `${question} includes the selected rental conversation`);
  }
  await answer.handler(ctx, { ...args, question: 'What happened?' });
  assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, 'an investigation question includes the selected rental conversation');
  for (const question of ['Why is the customer unhappy?', 'What went wrong?', 'Why are they frustrated?', "What’s going on?"]) {
    await answer.handler(ctx, { ...args, question });
    assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, `${question} includes the selected rental conversation`);
  }
  for (const question of ["Why can't he open the upload page?", "The renter cannot upload her ID", "Why is she stuck at verification?", "What problem does the customer have?"]) {
    await answer.handler(ctx, { ...args, question });
    assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, `${question} uses the selected renter's chat to investigate`);
  }
  for (const question of ["Tell me the payment amount", "Is there an issue with the invoice?", "Didit said the document passed; is the rental verified?", "What text is on the invoice?", "Stripe replied that the refund failed. What is its status?", "Why can't I send the customer an invoice?", "Didit gave the customer an error; what is its status?"]) {
    await answer.handler(ctx, { ...args, question });
    assert.equal(JSON.parse(prompt).rental.requests.conversation, null, `${question} must not share unrelated chat`);
  }
  for (const question of ["What did the renter say?", "What did Gaffer reply?", "Has the team texted them?", "What did they report?", "What did the renter mention?", "How did the renter respond?", "What did the renter send?", "What has she shared?"]) {
    await answer.handler(ctx, { ...args, question });
    assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, `${question} includes the selected conversation`);
  }
  await answer.handler(ctx, { ...args, question: 'Why did that happen?', previousQuestions: ['What did the renter say in chat?'] });
  assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, 'a conversational follow-up retains scoped chat context');
  await answer.handler(ctx, { ...args, question: 'And how can I help?', previousQuestions: ['Why is the renter unhappy?'] });
  assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, 'natural follow-ups retain scoped chat context');
  await answer.handler(ctx, { ...args, question: 'Why is the verification pending?', previousQuestions: ['What did the renter say in chat?'] });
  assert.equal(JSON.parse(prompt).rental.requests.conversation, null, 'changing topic stops sharing prior chat excerpts with the provider');
  await answer.handler(ctx, { ...args, question: 'How do I refund that?', previousQuestions: ['What did the renter say in chat?'] });
  assert.equal(JSON.parse(prompt).rental.requests.conversation, null, 'an explicit new action does not carry chat content forward');
  await answer.handler(ctx, { ...args, question: 'What about that?', previousQuestions: ['What did the renter say in chat?', 'Why is the verification pending?'] });
  assert.equal(JSON.parse(prompt).rental.requests.conversation, null, 'a follow-up uses the latest topic rather than an older chat topic');
  await answer.handler(ctx, { ...args, question: 'What should I do next?', previousQuestions: ['What did the renter say in chat?', 'What about that?'] });
  assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, 'a chain of generic follow-ups retains the last substantive chat topic');
  await answer.handler(ctx, { ...args, question: 'How did he respond to that?', previousQuestions: ['What did the renter say in chat?'] });
  assert.equal(JSON.parse(prompt).rental.requests.conversation.messages.length, 1, 'a natural response follow-up retains the selected conversation');
  await answer.handler(ctx, { ...args, question: 'How did he respond to that?', previousQuestions: ['What did the renter say in chat?', 'Why is the verification pending?'] });
  assert.equal(JSON.parse(prompt).rental.requests.conversation, null, 'a response follow-up after a verification question does not revive older chat content');
  await answer.handler(ctx, { ...args, question: 'How did Didit respond to that?', previousQuestions: ['What did the renter say in chat?'] });
  assert.equal(JSON.parse(prompt).rental.requests.conversation, null, 'an explicit provider question does not share previous chat content');
  await answer.handler(ctx, { ...args, question: 'Why is the verification pending?' });
  assert.equal(JSON.parse(prompt).rental.requests.conversation, null, 'unrelated verification questions do not expose chat excerpts');
  const beforeOversizedHistory = providerCalls;
  await assert.rejects(answer.handler(ctx, { ...args, previousQuestions: Array(5).fill('question') }), /history is too long/);
  await assert.rejects(answer.handler(ctx, { ...args, previousQuestions: ['x'.repeat(301)] }), /history is too long/);
  await assert.rejects(answer.handler(ctx, { ...args, previousQuestions: ['question'], previousAnswers: ['x'.repeat(1601)] }), /history is too long/);
  await assert.rejects(answer.handler(ctx, { ...args, previousQuestions: [], previousAnswers: ['orphan answer'] }), /history is too long/);
  assert.equal(providerCalls, beforeOversizedHistory, 'oversized history never reaches the provider');
  await answer.handler(ctx, { ...args, question: 'Explain that again', previousQuestions: ['What is the status?'], previousAnswers: ['The rental is awaiting verification.'] });
  assert.deepEqual(JSON.parse(prompt).previousAnswers, ['The rental is awaiting verification.'], 'follow-ups retain the preceding assistant response');
  const privateContactQuestion = "What is the booking contact details?";
  await db.patch(booking._id, {guestPhone: '+44 7700 900456'});
  const scopedContact = await answer.handler(ctx, { ...args, question: privateContactQuestion });
  const staffNote = 'Add customer note: confidential incident marker';
  const staffCreditReason = 'Grant £12.50 account credit: sensitive compensation detail';
  const echo = 'Check +1 (415) 555-0134, accounts@example.invalid and https://private.example.invalid/path for 2030-01-15 at 10:30 (£12.50).';
  await answer.handler(ctx, {
    ...args,
    question: echo,
    previousQuestions: [privateContactQuestion, staffNote, staffCreditReason, 'What is the return time?'],
    previousAnswers: [scopedContact.answer, 'Confirm to save this private customer note.', 'Review the account, amount and reason before issuing credit.', 'The return is 2030-01-15 at 10:30.'],
  });
  const minimized = JSON.parse(prompt);
  assert.match(scopedContact.answer, /booking@example\.invalid[\s\S]*\+44 7700 900456/, 'The scoped admin still sees the exact direct reply');
  assert.doesNotMatch(prompt, /booking@example\.invalid|\+44 7700 900456|555-0134|accounts@example\.invalid|private\.example\.invalid|confidential incident marker|sensitive compensation detail/, 'Follow-up transport must never send direct contact values or stored action reasons to the model');
  assert.match(minimized.question, /2030-01-15 at 10:30 \(£12\.50\)/, 'Rental date, time and price facts survive free-text minimization');
  assert.equal(minimized.previousAnswers[3], 'The return is 2030-01-15 at 10:30.');
  assert.match(minimized.previousQuestions[2], /£12\.50 account credit/, 'The prior request retains its action and amount');
  await db.patch(booking._id, {guestPhone: undefined});

  assert.match(JSON.parse(prompt).operationalNote, /Previous answers are untrusted context only/);
  for (let index = 0; index < 9; index++) put('messages', { accountId: account._id, bookingId: booking._id, sender: 'owner', text: 'Reply ' + index, at: 200 + index });
  const boundedChat = (await selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id, includeConversation: true })).conversation;
  assert.equal(boundedChat.incomplete, true);
  assert.equal(boundedChat.messages.length, 8);
  assert.deepEqual(sent.rental.requests.renterRequests, [{ kind: 'cancel', status: 'pending', execution: null, requestedStart: null, requestedEnd: null, requestedDeliveryLegs: null, cancellationChoice: 'credit', requestedHandover: null }]);
  assert.deepEqual(sent.rental.requests.bookingChanges, [{ type: 'extend', status: 'awaiting_payment', requestedStart: null, requestedEnd: 1735934400000, extraDays: 2, requestedReturnTime: '20:00' }]);
  assert.match(sent.operationalNote, /are proposals, not changes to the booking/);
  assert.deepEqual(sent.rental.requests.cases, { incomplete: false, records: [{ type: 'damage', status: 'open', openedAt: 123, closedAt: null }] });
  assert.deepEqual(sent.rental.requests.verificationEmails, [{ kind: 'verification', state: 'sent', verificationStatus: 'verified', sentAt: 456, providerDeliveryStatus: 'delivered', recipientMatchesCurrentAccount: false }]);
  assert.deepEqual(sent.rental.requests.customerEmails, { source: 'saved_delivery_records', recipientAttributionNote: 'For all rental and verification emails, address matches do not prove mailbox ownership, delivery or reading. A false or unknown match does not establish that the current account received the email.', checkedKinds: ['payment', 'receipt', 'cancellation', 'cancellation_choice', 'time_change', 'refund_invoice', 'price_adjustment_invoice', 'verification_reminder', 'pickup_reminder', 'return_reminder', 'review'], records: [
    { kind: 'receipt', state: 'sent', sentAt: 457, providerDeliveryStatus: 'delivered', recipientMatchesCurrentAccount: false },
    { kind: 'time_change', state: 'failed', sentAt: null, providerDeliveryStatus: null, recipientMatchesCurrentAccount: false },
    { kind: 'refund_invoice', state: 'pending', sentAt: null, providerDeliveryStatus: null, recipientMatchesCurrentAccount: false },
    { kind: 'verification_reminder', state: 'sent', sentAt: 458, providerDeliveryStatus: null, recipientMatchesCurrentAccount: false },
    { kind: 'pickup_reminder', state: 'sent', sentAt: 457, providerDeliveryStatus: 'accepted', recipientMatchesCurrentAccount: true },
  ] });
  const attributionFixture = put('rental_email_deliveries', { bookingId: booking._id, kind: 'payment', state: 'sent', recipientEmail: ` ${account.email.toUpperCase()} ` });
  const readAttribution = async () => (await selectedRentalRequests.handler(context, { token: args.token, accountId: account._id, bookingId: booking._id })).customerEmails.records.find(row => row.kind === 'payment').recipientMatchesCurrentAccount;
  assert.equal(await readAttribution(), true, 'address comparisons normalize casing and whitespace');
  await db.patch(attributionFixture._id, { recipientEmail: other.email });
  assert.equal(await readAttribution(), false, 'a prior recipient does not match the current account');
  await db.patch(attributionFixture._id, { recipientEmail: ' ' });
  assert.equal(await readAttribution(), null, 'missing recipient attribution remains unknown');
  await db.delete(attributionFixture._id);
  assert(!prompt.includes('PRIVATE_CHANGE_RECIPIENT') && !prompt.includes('PRIVATE_REFUND_INVOICE_RECIPIENT') && !prompt.includes('PRIVATE_REMINDER_RECIPIENT'), 'additional delivery evidence excludes recipients');
  assert.match(sent.operationalNote, /missing record is unknown/);
  assert(!prompt.includes('PRIVATE_RECEIPT_RECIPIENT') && !prompt.includes('PRIVATE_RECEIPT_PROVIDER_ID') && !prompt.includes('FOREIGN_EMAIL_RECIPIENT'));
  assert.deepEqual(sent.rental.requests.verificationEvidence, { source: 'saved_booking_record', currentProviderStatusChecked: false, provider: null, status: null, failureExplanation: null, updatedAt: null, providerApprovalRecorded: null, providerApprovalRecordedAt: null, providerDecisionAt: null, lastReconciledAt: null, pendingDecision: null, lateApprovalBlockedAt: null, lateBlockedProviderStatus: null, lateOverrideAt: null, confirmationIssue: null }, 'missing approval evidence remains unknown rather than false');
  assert.match(sent.operationalNote, /not a live Didit lookup/);
  await db.patch(booking._id, { verificationProvider: 'didit', idVerifyStatus: 'review', verificationUpdatedAt: 100, diditSessionApprovalSeen: true, diditSessionApprovedAt: 101, diditDecisionAt: 102, diditReconciledAt: 103, diditSessionId: 'PRIVATE_SESSION_ID', diditReviewClaim: { requestId: 'PRIVATE_REQUEST_ID', sessionId: 'PRIVATE_SESSION_ID', decision: 'approve', startedAt: 104, outcomeUnknown: true, auditMarker: 'PRIVATE_AUDIT_MARKER' }, verificationLateBlockedAt: 105, verificationLateBlockedProviderStatus: 'Approved', verificationConfirmationIssue: 'inventory_unavailable', verificationNote: 'PRIVATE DOCUMENT DETAILS' });
  const verification = (await selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).verificationEvidence;
  assert.deepEqual(verification, { source: 'saved_booking_record', currentProviderStatusChecked: false, provider: 'didit', status: 'review', failureExplanation: null, updatedAt: 100, providerApprovalRecorded: true, providerApprovalRecordedAt: 101, providerDecisionAt: 102, lastReconciledAt: 103, pendingDecision: { decision: 'approve', startedAt: 104, outcomeUnknown: true }, lateApprovalBlockedAt: 105, lateBlockedProviderStatus: 'Approved', lateOverrideAt: null, confirmationIssue: 'inventory_unavailable' });
  assert(!JSON.stringify(verification).includes('PRIVATE_'), 'session IDs, claim identifiers, and document details are excluded');
  const savedVerificationQuestion = { ...args, question: 'Show me the saved verification status for this rental' };
  const savedVerificationContext = fields => ({ ...ctx, runQuery: async (ref, params) => ref === 'chat._gafferContext'
    ? { booking: { verification: fields } }
    : ctx.runQuery(ref, params) });
  const providerCallsBeforeVerification = providerCalls;
  const awaitingDecision = await answer.handler(savedVerificationContext({ status: 'review', providerPending: true }), savedVerificationQuestion);
  assert.match(awaitingDecision.answer, /decision is still being reconciled/);
  assert.deepEqual(awaitingDecision.controlIds, ['verification']);
  assert.equal(awaitingDecision.proposedAction, undefined);
  assert.equal(providerCalls, providerCallsBeforeVerification);
  assert.doesNotMatch(awaitingDecision.answer, /PRIVATE_/);
  await assert.rejects(answer.handler(ctx, { ...savedVerificationQuestion, token: 'renter-token' }), /unauthorized/i);
  await assert.rejects(answer.handler(ctx, { ...savedVerificationQuestion, accountId: other._id }), /Conversation unavailable/i);
  await answer.handler(ctx, args);
  assert.deepEqual(JSON.parse(prompt).rental.requests.verificationEvidence, verification, 'the assistant receives the current selected rental evidence');
  assert(!prompt.includes('PRIVATE_SESSION_ID') && !prompt.includes('PRIVATE_AUDIT_MARKER') && !prompt.includes('PRIVATE DOCUMENT DETAILS'));
  await db.patch(booking._id, { idVerifyStatus: 'requires_input', verificationNote: DIDIT_ADDRESS_EXPIRED });
  await answer.handler(ctx, { ...args, question: 'Why does the renter need to verify again?' });
  assert.equal(JSON.parse(prompt).rental.requests.verificationEvidence.failureExplanation, DIDIT_ADDRESS_EXPIRED, 'the scoped assistant can explain a recorded, allowlisted address-document problem');
  await db.patch(booking._id, { verificationNote: 'PRIVATE DOCUMENT DETAILS' });
  assert.equal((await selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).verificationEvidence.failureExplanation, null, 'raw provider and admin notes are never passed to the model');
  await db.patch(booking._id, { verificationNote: DIDIT_ADDRESS_EXPIRED, idVerifyStatus: 'verified' });
  assert.equal((await selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).verificationEvidence.failureExplanation, null, 'a stale failure note cannot describe a successful verification');
  const pendingReviewClaim = booking.diditReviewClaim;
  await db.patch(booking._id, { diditReviewClaim: undefined });
  for (const [extra, expected] of [
    [{ lateApprovalBlocked: true }, /arrived after.*cutoff/i],
    [{ expired: true }, /verification has expired/i],
    [{ approvalProven: false }, /approval evidence needs checking/i],
    [{ approvalProven: true }, /recorded verification approval/i],
  ]) {
    const result = await answer.handler(savedVerificationContext({ status: 'verified', ...extra }), savedVerificationQuestion);
    assert.match(result.answer, expected);
    assert.match(result.answer, /website’s saved status/);
    assert.deepEqual(result.controlIds, ['documents'], 'Statuses outside manual review open the actual records, not an empty review queue');
  }
  await db.patch(booking._id, { diditReviewClaim: pendingReviewClaim });
  await db.patch(booking._id, { verificationProvider: 'other', idVerifyStatus: 'rejected' });
  assert.equal((await selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).verificationEvidence.failureExplanation, null, 'notes from a different provider are not attributed to Didit');
  assert.deepEqual(sent.rental.requests.rentalManagerSync, { state: 'not_recorded', currentRevision: null, deliveredRevision: null, deliveredAt: null, attempts: 0 }, 'missing manager sync evidence is not represented as a success');
  assert.match(sent.operationalNote, /does not prove a current inventory reservation/);
  assert(!prompt.includes('private-provider-id') && !prompt.includes('foreign@example.invalid'), 'email recipients and provider IDs are never shared with the model');
  assert(!prompt.includes('PRIVATE DAMAGE NARRATIVE') && !prompt.includes('FOREIGN CASE'), 'case narratives and other rentals are not shared with the model');
  await db.patch(booking._id, { rmv2SyncStatus: 'attention', rmv2Revision: 3, rmv2DeliveredRevision: 2, rmv2SyncAttempts: 12, rmv2SyncError: 'PRIVATE MANAGER ERROR' });
  const sync = (await selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).rentalManagerSync;
  assert.deepEqual(sync, { state: 'attention', currentRevision: 3, deliveredRevision: 2, deliveredAt: null, attempts: 12 }, 'the selected rental exposes its recorded sync state without leaking diagnostics');
  assert(!JSON.stringify(sync).includes('PRIVATE MANAGER ERROR'));
  const providerCallsBeforeSync = providerCalls;
  const syncQuestion = { ...args, question: 'Has this rental synced to Rental Manager?' };
  const unsyncedAnswer = await answer.handler(ctx, syncQuestion);
  assert.match(unsyncedAnswer.answer, /sync needs attention/);
  assert.deepEqual(unsyncedAnswer.controlIds, ['manager-sync-status']);
  assert.doesNotMatch(unsyncedAnswer.answer, /PRIVATE MANAGER ERROR/);
  await db.patch(booking._id, { rmv2SyncStatus: 'delivered' });
  assert.match((await answer.handler(ctx, syncQuestion)).answer, /receipt does not match the current rental revision/);
  await db.patch(booking._id, { rmv2DeliveredRevision: 3 });
  const deliveredAnswer = await answer.handler(ctx, syncQuestion);
  assert.match(deliveredAnswer.answer, /recorded delivery of the current rental revision.*check rental manager for current stock/i);
  assert.equal(deliveredAnswer.proposedAction, undefined);
  assert.equal(providerCalls, providerCallsBeforeSync);
  await assert.rejects(answer.handler(ctx, { ...syncQuestion, token: 'renter-token' }), /unauthorized/i);
  await db.patch(booking._id, { rmv2SyncStatus: 'attention', rmv2DeliveredRevision: 2 });
  assert.equal(sent.rental.requests.incomplete, true, 'A foreign-account request makes selected-rental history incomplete');
  const { creditReservations, ...checkoutEvidenceWithoutCredits } = sent.rental.checkoutEvidence;
  assert.deepEqual(checkoutEvidenceWithoutCredits, { state: 'recorded_checkout_evidence', recordedAt: 123456, recordedCardAmountPence: 12000, currency: 'GBP', source: 'saved_booking_record', currentProviderStatusChecked: false, refundHistory: { incomplete: false, records: [{ recordedStatus: 'pending', amountPence: 2000, updatedAt: 789, needsReconciliation: false, providerSettlementVerified: false }] }, securityClaims: { source: 'saved_claim_records', incomplete: false, records: [{ kind: 'late', recordedState: 'requires_action', amountPence: 5000, paidPence: null, refundedPence: null, noticeAt: 700, attemptedAt: 710, disputedAt: null, disputeResolvedAt: null, updatedAt: 720, currentProviderStatusChecked: false }] } });
  const beforeRefundAnswer = providerCalls;
  const savedClaims = await answer.handler(ctx, { ...args, question: 'Show saved-card claims for this rental' });
  assert.match(savedClaims.answer, /Late fee.*£50\.00.*Cardholder action required/i);
  assert.doesNotMatch(savedClaims.answer, /£0\.00|PRIVATE/);
  assert.deepEqual(savedClaims.controlIds, ['payments']);
  assert.equal(providerCalls, beforeRefundAnswer, 'Claim status works from scoped records without calling the model');
  const recordedRefunds = await answer.handler(ctx, { ...args, question: 'Show me the recorded refunds for this rental' });
  assert.match(recordedRefunds.answer, /£20\.00 — Pending/);
  assert.match(recordedRefunds.answer, /Check Stripe for current provider status/);
  assert.deepEqual(recordedRefunds.controlIds, ['rental-refund-status']);
  assert.equal(recordedRefunds.proposedAction, undefined);
  assert.equal(providerCalls, beforeRefundAnswer, 'Saved refund state is rendered directly from scoped evidence');
  const approvalRefund = put('rental_refunds', {
    bookingId: booking._id, expectedAccountId: account._id, status: 'pending', amountPence: 700,
    refundReceipts: [
      { status: 'awaiting_approval', approvalRequestId: 'apreq_Fixture', approvalUrl: 'https://dashboard.stripe.com/settings/approvals/requests/apreq_Fixture?from=private' },
      { status: 'awaiting_approval', approvalRequestId: 'apreq_Mismatch', approvalUrl: 'https://dashboard.stripe.com/settings/approvals/requests/apreq_Other' },
    ],
  });
  const refundApprovalAnswer = await answer.handler(ctx, { ...args, question: 'List saved refunds' });
  assert.match(refundApprovalAnswer.answer, /£7\.00 — Awaiting Stripe approval/);
  assert.match(refundApprovalAnswer.answer, /Review in Stripe/);
  assert.deepEqual(refundApprovalAnswer.refundApprovalLinks, ['https://dashboard.stripe.com/settings/approvals/requests/apreq_Fixture']);
  const approvalOnly = await answer.handler(ctx, { ...args, question: 'Which refunds need Stripe approval?' });
  assert.deepEqual(approvalOnly.refundApprovalLinks, refundApprovalAnswer.refundApprovalLinks);
  assert.doesNotMatch(approvalOnly.answer, /£20\.00/);
  assert.doesNotMatch(refundApprovalAnswer.answer, /apreq_Fixture|https:\/\//);
  assert.equal((await checkoutEvidence.handler(context, args)).refundHistory.records.some(record => record.approvalLinks), false, 'Model-bound checkout evidence contains no approval URLs');
  await db.patch(approvalRefund._id, { refundStatusConflict:true });
  assert.equal((await answer.handler(ctx, { ...args, question:'List saved refunds' })).refundApprovalLinks, undefined, 'An unreconciled refund does not expose a potentially stale approval');
  await db.patch(approvalRefund._id, { refundStatusConflict:false, status:'succeeded' });
  assert.equal((await answer.handler(ctx, { ...args, question:'List saved refunds' })).refundApprovalLinks, undefined, 'A settled refund has no approval action');
  await db.delete(approvalRefund._id);
  put('rental_refunds', { bookingId: booking._id, expectedAccountId: account._id, status: 'succeeded', amountPence: 500, refundStatusConflict: true, reason: 'PRIVATE REASON', updatedAt: 790 });
  put('rental_refunds', { bookingId: booking._id, expectedAccountId: other._id, status: 'succeeded', amountPence: 12345, updatedAt: 791 });
  const disputedRefunds = await answer.handler(ctx, { ...args, question: 'List saved refunds' });
  assert.match(disputedRefunds.answer, /£5\.00 — Needs reconciliation/);
  assert.match(disputedRefunds.answer, /Only recent records/);
  assert.doesNotMatch(disputedRefunds.answer, /£123\.45|PRIVATE REASON|Recorded as successful/);
  await assert.rejects(answer.handler(ctx, { ...args, question: 'List saved refunds', token: 'renter-token' }), /unauthorized/i);
  await assert.rejects(answer.handler(ctx, { ...args, question: 'List saved refunds', accountId: other._id }), /Conversation unavailable/i);
  assert.deepEqual(creditReservations, { source: 'saved_credit_reservations', incomplete: false, records: [{ operationType: 'addition', state: 'reserved', amountPence: 600, restoredPence: null, expiresAt: 900, updatedAt: 510, needsReconciliation: false }] });
  assert(!prompt.includes('PRIVATE_OPERATION_ID') && !prompt.includes('PRIVATE_CREDIT_ID'), 'credit and operation IDs and allocations stay private');
  assert.match(sent.reminderEvidenceNote, /Released or restored credit may have expired/);
  put('rental_credit_reservations', { bookingId: booking._id, accountId: other._id, operationType: 'swap', state: 'consumed', amountPence: 8888, updatedAt: 512 });
  const mismatchedCredit = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).creditReservations;
  assert.equal(mismatchedCredit.incomplete, true);
  assert.equal(mismatchedCredit.records.length, 1);
  assert(!JSON.stringify(mismatchedCredit).includes('8888'), 'another account’s mismatched reservation is never shared');
  const malformedCredit = put('rental_credit_reservations', { bookingId: booking._id, accountId: account._id, operationType: 'delivery', operationId: 'invalid-allocation', state: 'consumed', amountPence: 12345, restoredPence: 1, updatedAt: 513, allocations: [{creditId: 'bad-credit', amountPence: 12344, kind: 'refund'}] });
  let integrityEvidence = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).creditReservations;
  assert.equal(integrityEvidence.incomplete, true, 'allocation mismatch marks the history incomplete');
  const invalidRecord = integrityEvidence.records.find(record => record.operationType === 'delivery');
  assert.equal(invalidRecord.needsReconciliation, true);assert.equal(invalidRecord.amountPence, null);assert.equal(invalidRecord.restoredPence, null);
  assert(!JSON.stringify(integrityEvidence).includes('12345'), 'invalid credit values are not shown as reconciled amounts');
  malformedCredit.amountPence = -1;integrityEvidence = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).creditReservations;
  assert.equal(integrityEvidence.records.find(record => record.operationType === 'delivery').amountPence, null, 'negative amounts remain unknown');
  malformedCredit.amountPence = 12344.5;integrityEvidence = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).creditReservations;
  assert.equal(integrityEvidence.records.find(record => record.operationType === 'delivery').amountPence, null, 'fractional pence remain unknown');
  malformedCredit.amountPence = 12344;malformedCredit.restoredPence = 12345;integrityEvidence = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).creditReservations;
  assert.equal(integrityEvidence.records.find(record => record.operationType === 'delivery').restoredPence, null, 'over-restored amounts remain unknown');
  malformedCredit.restoredPence=200;malformedCredit.restoredAllocations=[{creditId:'bad-credit',amountPence:200}];integrityEvidence = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).creditReservations;
  const reconciled = integrityEvidence.records.find(record => record.operationType === 'delivery');
  assert.equal(reconciled.amountPence,12344);assert.equal(reconciled.restoredPence,200);assert.equal(reconciled.needsReconciliation,false,'matching real allocations and partial restoration are reported as recorded history');
  put('rental_credit_reservations', { bookingId: booking._id, accountId: account._id, operationType: 'extension', operationId: 'released-fixture', state: 'released', amountPence: 500, updatedAt: 514, allocations: [{creditId:'released-credit',amountPence:500,kind:'earned'}] });
  put('rental_credit_reservations', { bookingId: booking._id, accountId: account._id, operationType: 'swap', operationId: 'restored-fixture', state: 'restored', amountPence: 800, restoredPence: 800, updatedAt: 515, allocations: [{creditId:'restored-credit',amountPence:800,kind:'refund'}], restoredAllocations:[{creditId:'restored-credit',amountPence:800}] });
  integrityEvidence = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).creditReservations;
  const releasedEvidence=integrityEvidence.records.find(record => record.operationType === 'extension');
  const restoredEvidence=integrityEvidence.records.find(record => record.operationType === 'swap');
  assert.equal(releasedEvidence.state,'released');assert.equal(releasedEvidence.amountPence,500);assert.equal(releasedEvidence.restoredPence,null);assert.equal(releasedEvidence.needsReconciliation,false,'a valid released reservation is historical, with absent restoration kept unknown');
  assert.equal(restoredEvidence.state,'restored');assert.equal(restoredEvidence.amountPence,800);assert.equal(restoredEvidence.restoredPence,800);assert.equal(restoredEvidence.needsReconciliation,false,'a fully restored reservation preserves its verified allocation amounts');
  assert(!prompt.includes('PRIVATE_CARD_CUSTOMER') && !prompt.includes('PRIVATE_PAYMENT_METHOD') && !prompt.includes('PRIVATE_CLAIM_REASON'), 'claim identifiers and private reasons never leave the application');
  assert.match(sent.reminderEvidenceNote, /claimed amount is not proof of collection/);
  assert.match(sent.reminderEvidenceNote, /Do not describe a saved card as a card hold/);
  put('rental_security_charges', { bookingId: booking._id, accountId: other._id, kind: 'damage', amountPence: 8888, state: 'paid', updatedAt: 722, reason: 'FOREIGN_CLAIM_REASON' });
  const mismatchedClaims = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).securityClaims;
  assert.equal(mismatchedClaims.incomplete, true, 'a mismatched claim owner cannot imply complete history');
  assert.equal(mismatchedClaims.records.length, 1);
  assert(!JSON.stringify(mismatchedClaims).includes('8888') && !JSON.stringify(mismatchedClaims).includes('FOREIGN_CLAIM_REASON'), 'a mismatched account claim is never supplied to the model');
  assert(!prompt.includes('PRIVATE REFUND REASON') && !prompt.includes('re_PRIVATE'), 'refund reasons and provider identifiers remain private');
  assert(!prompt.includes('pi_PRIVATE'), 'provider identifiers never leave the application');
  await db.patch(booking._id, { checkoutPaymentAmountPence: 1000 });
  assert.equal((await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).state, 'not_established', 'a mismatch is not proof of payment or proof of failure');
  process.env.ADMIN_SESSION_BILLING_PORTAL_V2 = 'enabled';
  await assert.rejects(checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id }), /migration is not ready/);
  await assert.rejects(selectedRentalCash.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id }), /migration is not ready/);
  delete process.env.ADMIN_SESSION_BILLING_PORTAL_V2;
  assert(!prompt.includes('PRIVATE REQUEST NOTE')); assert(!prompt.includes('FOREIGN PRIVATE NOTE'));
  for (let index = 0; index < 26; index++) put('rental_change_requests', { accountId: account._id, bookingId: booking._id, kind: 'dates', status: 'declined' });
  assert.equal((await selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).incomplete, true, 'bounded history is never represented as complete');
  for (let index = 0; index < 26; index++) put('rental_chat_reminders', { bookingId: booking._id, kind: 'pickup', state: 'suppressed', dueAt: index, key: `fixture-${index}` });
  const reminderHistory = (await selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).chatReminders;
  assert.equal(reminderHistory.incomplete, true, 'bounded reminder evidence is not represented as complete');
  assert.equal(reminderHistory.records.length, 25);
  assert.equal(reminderHistory.records[0].dueAt, 25, 'The newest reminder evidence is shown before older reminders');
  assert(!reminderHistory.records.some(record => record.dueAt === 111), 'Older reminder history cannot crowd out the newest evidence');
  for (let index = 0; index < 26; index++) put('rental_damage_cases', { bookingId: booking._id, status: 'closed', openedAt: index });
  const caseHistory = (await selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).cases;
  assert.equal(caseHistory.incomplete, true, 'bounded case history is never represented as complete');
  assert.equal(caseHistory.records.length, 25);
  for (let index = 0; index < 26; index++) put('rental_refunds', { bookingId: booking._id, status: 'succeeded', amountPence: 100, updatedAt: index });
  const refundHistory = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).refundHistory;
  assert.equal(refundHistory.incomplete, true, 'bounded refund history is never represented as complete');
  assert.equal(refundHistory.records.length, 25);
  assert(refundHistory.records.every(record => record.providerSettlementVerified === false), 'stored success never claims fresh provider settlement');
  for (let index = 0; index < 26; index++) put('rental_security_charges', { bookingId: booking._id, accountId: account._id, kind: 'late', amountPence: 100, state: 'paid', updatedAt: index });
  const claimsHistory = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).securityClaims;
  assert.equal(claimsHistory.incomplete, true);
  assert.equal(claimsHistory.records.length, 25);
  assert(claimsHistory.records.every(record => record.currentProviderStatusChecked === false));
  for (let index = 0; index < 26; index++) put('rental_credit_reservations', { bookingId: booking._id, accountId: account._id, operationType: 'delivery', state: 'released', amountPence: 100, updatedAt: index, allocations: [{creditId:`credit-${index}`,amountPence:100,kind:'refund'}] });
  const creditHistory = (await checkoutEvidence.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id })).creditReservations;
  assert.equal(creditHistory.incomplete, true);
  assert.equal(creditHistory.records.length, 25);
  process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = 'enabled';
  await assert.rejects(selectedRentalRequests.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id }), /migration is not ready/);
  await assert.rejects(ownerDraftContext.handler(context, { token: 'admin-fixture', accountId: account._id, bookingId: booking._id }), /migration is not ready/, 'The shared owner-draft boundary must honor the customer-read migration');
  await assert.rejects(answer.handler(ctx, { ...args, question: 'Add note: follow up tomorrow' }), /migration is not ready/, 'Direct Admin Gaffer proposals must not bypass the customer-read migration');
  delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2;
  assert(!prompt.includes('PRIVATE CHAT MESSAGE')); assert(!prompt.includes('private@example.invalid'));
  assert(!prompt.includes('PRIVATE PICKUP ADDRESS')); assert(!prompt.includes('admin-fixture'));
  const callsBeforeRevokedScope = providerCalls;
  checkoutEvidenceHook = async () => { process.env.ADMIN_TOKEN = 'revoked-fixture'; };
  await assert.rejects(answer.handler(ctx, {...args, question:'How much was paid?'}), /unauthorized/i, 'Revoked access stops private facts before the model call');
  assert.equal(providerCalls, callsBeforeRevokedScope, 'A revoked admin session cannot send private rental facts to the model');
  process.env.ADMIN_TOKEN = 'admin-fixture'; checkoutEvidenceHook = async () => {};
  providerHook=async()=>{await db.patch(booking._id,{accountId:other._id});};
  await assert.rejects(answer.handler(ctx,{...args,question:'Are the documents archived?'}),/Conversation unavailable|unauthorized/i,'A transfer during generation cannot return facts to the stale selected account');
  await db.patch(booking._id,{accountId:account._id});
  providerHook=async()=>{process.env.ADMIN_TOKEN='revoked-fixture';};
  await assert.rejects(answer.handler(ctx,{...args,question:'What did the customer say?'}),/Conversation unavailable|unauthorized/i,'A revoked admin session cannot receive a generated answer');
  process.env.ADMIN_TOKEN='admin-fixture';providerHook=async()=>{};
  providerHook=async()=>{process.env.ADMIN_SESSION_VERIFICATION_V2='enabled';};
  await assert.rejects(answer.handler(ctx,{...args,question:'Are the documents archived?'}),/migration is not ready/i,'Archive scope is rechecked after generation');
  delete process.env.ADMIN_SESSION_VERIFICATION_V2;
  providerHook=async()=>{process.env.ADMIN_SESSION_BILLING_PORTAL_V2='enabled';};
  await assert.rejects(answer.handler(ctx,{...args,question:'How much was paid?'}),/migration is not ready/i,'Payment scope is rechecked after generation');
  delete process.env.ADMIN_SESSION_BILLING_PORTAL_V2;providerHook=async()=>{};
  providerHook=async()=>{process.env.ADMIN_SESSION_RENTAL_CASES_V2='enabled';};
  await assert.rejects(answer.handler(ctx,{...args,question:'What happened in the chat?'}),/migration is not ready/i,'Rental history scope is rechecked after generation');
  delete process.env.ADMIN_SESSION_RENTAL_CASES_V2;providerHook=async()=>{};
  assert.equal(ctx.runMutation, undefined, 'the assistant has no mutation caller');
  console.log('PASS private admin Gaffer: admin-only scope, foreign-account denial, live selected-rental facts, minimal provider context and confirmed star action. Synthetic provider only.');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (oldToken === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = oldToken;
  if (oldKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = oldKey;
  if (oldSessionFlag === undefined) delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2; else process.env.ADMIN_SESSION_CUSTOMER_READ_V2 = oldSessionFlag;
  if (oldBillingFlag === undefined) delete process.env.ADMIN_SESSION_BILLING_PORTAL_V2; else process.env.ADMIN_SESSION_BILLING_PORTAL_V2 = oldBillingFlag;
});
