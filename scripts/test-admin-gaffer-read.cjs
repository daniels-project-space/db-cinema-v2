const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load, db, put, setMock, tables } = require('./lib/rentalTestHarness.cjs');
let providerCalls = 0, prompt, systemPrompt, providerHook = async () => {}, checkoutEvidenceHook = async () => {};
setMock('@openrouter/ai-sdk-provider', { createOpenRouter: () => () => ({}) });
setMock('ai', { generateObject: async options => { providerCalls++; prompt = options.prompt; systemPrompt = options.system; await providerHook(); return { object: { answer: 'The address check is waiting.' } }; } });
const { answer } = load('convex/adminGaffer.ts');
const { setStarred, setStarredFromRental, addNote, setEncoreLevel } = load('convex/accountAdmin.ts');
const { ownerDraftContext } = load('convex/rentalChat.ts');
const { selectedRentalRequests } = load('convex/adminGafferRequests.ts');
const { checkoutEvidence, selectedRentalCash } = load('convex/adminGafferPayment.ts');
const { selectedRentalArchive } = load('convex/adminGafferArchive.ts');
const { accountRentalHistory } = load('convex/adminGafferHistory.ts');
const { recheck, encoreAction, starAction, customerContact, creditAction, findCustomerByEmail, findCustomerByBookingId } = load('convex/adminGafferScope.ts');
const { grantAdmin } = load('convex/accountCredits.ts');
const { DIDIT_ADDRESS_EXPIRED } = load('shared/diditFailureReason.ts');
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
    return { booking: { status: 'confirmed', verification: { checks: { address: 'waiting' } }, items: [{ title: 'Camera', qty: 1 }] },
      email: 'private@example.invalid', messages: [{ text: 'PRIVATE CHAT MESSAGE' }], location: 'PRIVATE PICKUP ADDRESS',
      membership: { active: false }, accountCredit: { available: 0 } };
  }
  if (ref === 'adminGafferRequests.selectedRentalRequests') return selectedRentalRequests.handler(context, args);
  if (ref === 'adminGafferPayment.checkoutEvidence') { const result = await checkoutEvidence.handler(context, args); await checkoutEvidenceHook(); return result; }
  if (ref === 'adminGafferPayment.selectedRentalCash') return selectedRentalCash.handler(context, args);
  if (ref === 'adminGafferArchive.selectedRentalArchive') return selectedRentalArchive.handler(context, args);
  if (ref === 'adminGafferHistory.accountRentalHistory') return accountRentalHistory.handler(context, args);
  if (ref === 'adminGafferScope.recheck') return recheck.handler(context, args);
  if (ref === 'adminGafferScope.encoreAction') return encoreAction.handler(context, args);
  if (ref === 'adminGafferScope.starAction') return starAction.handler(context, args);
  if (ref === 'adminGafferScope.customerContact') return customerContact.handler(context, args);
  if (ref === 'adminGafferScope.findCustomerByEmail') return findCustomerByEmail.handler(context, args);
  if (ref === 'adminGafferScope.findCustomerByBookingId') return findCustomerByBookingId.handler(context, args);
  if (ref === 'adminGafferScope.creditAction') return creditAction.handler(context, args);
  throw Error(`Unexpected query ${ref}`);
} };
const args = { token: 'admin-fixture', accountId: account._id, bookingId: booking._id, question: 'What is the address verification status?' };
(async () => {
  await assert.rejects(answer.handler(ctx, { ...args, token: 'renter-token' }), /unauthorized/);
  await assert.rejects(answer.handler(ctx, { ...args, accountId: other._id }), /Conversation unavailable/);
  await assert.rejects(answer.handler(ctx, { ...args, question: '  ' }), /Ask a question/);
  assert.equal(contextReads, 0); assert.equal(providerCalls, 0, 'unauthorized or invalid requests never reach private facts or the model');
  const cashBooking = put('bookings', {
    accountId: account._id, guestEmail: account.email, status: 'confirmed', currency: 'GBP', lineItems: [],
    total: 120, depositAmount: 20, checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP',
    checkoutPaymentAmountPence: 12000, checkoutPaidAt: 123456, stripePaymentIntentId: 'pi_PRIVATE_CASH',
  });
  const cashQuestion = { ...args, bookingId: cashBooking._id, question: 'How much did we actually make on this rental?' };
  const paymentPart = { paymentIntentId: cashBooking.stripePaymentIntentId, amountPence: 1500, status: 'succeeded', stripeRefundId: 're_PRIVATE' };
  const refund = put('rental_refunds', { bookingId: cashBooking._id, status: 'succeeded', amountPence: 1500, allocations: [paymentPart], parts: [paymentPart] });
  const cashAnswer = await answer.handler(ctx, cashQuestion);
  assert.match(cashAnswer.answer, /£85\.00/);
  assert.doesNotMatch(cashAnswer.answer, /pi_PRIVATE|re_PRIVATE|£120\.00/);
  assert.equal(contextReads, 0); assert.equal(providerCalls, 0, 'Revenue is answered from the selected rental ledger');
  await assert.rejects(answer.handler(ctx, { ...cashQuestion, accountId: other._id }), /Conversation unavailable/);
  await assert.rejects(selectedRentalCash.handler(context, { token: 'renter-token', accountId: account._id, bookingId: cashBooking._id }), /unauthorized/);
  await db.patch(cashBooking._id, { checkoutPaymentStatus: 'pending' });
  assert.match((await answer.handler(ctx, cashQuestion)).answer, /can’t confirm/i, 'Incomplete accounting must not be reported as a zero balance');
  await db.delete(refund._id);
  await db.delete(cashBooking._id);
  const invoiceReads = [];
  let invoiceAvailable = true;
  const invoiceContext = {...ctx, runQuery: async (ref, queryArgs) => {
    if (ref !== 'bookings.invoiceData') return ctx.runQuery(ref, queryArgs);
    invoiceReads.push(queryArgs);
    return invoiceAvailable ? {number:'DBC-FIXTURE', billingAddress:'PRIVATE PDF ADDRESS'} : null;
  }};
  const invoiceArgs = {...args, question: 'Download the invoice for this rental'};
  await assert.rejects(answer.handler(invoiceContext, {...invoiceArgs, token:'renter-token'}), /unauthorized/);
  assert.equal(invoiceReads.length,0);
  const readyInvoice = await answer.handler(invoiceContext, invoiceArgs);
  assert.equal(readyInvoice.invoiceReady,true);
  assert.deepEqual(invoiceReads,[{token:args.token,bookingId:booking._id,expectedAccountId:account._id}]);
  assert.doesNotMatch(JSON.stringify(readyInvoice),/PRIVATE PDF ADDRESS|DBC-FIXTURE/);
  invoiceAvailable = false;
  const unavailableInvoice = await answer.handler(invoiceContext, invoiceArgs);
  assert.equal(unavailableInvoice.invoiceReady,undefined);
  assert.deepEqual(unavailableInvoice.controlIds,['invoices']);
  const reassignedInvoice = {...invoiceContext, runQuery: async (ref, queryArgs) => {
    if (ref !== 'bookings.invoiceData') return invoiceContext.runQuery(ref, queryArgs);
    await db.patch(booking._id, {accountId: other._id});
    return {number:'DBC-FIXTURE'};
  }};
  try { await assert.rejects(answer.handler(reassignedInvoice, invoiceArgs), /Conversation unavailable/); }
  finally {await db.patch(booking._id, {accountId: account._id});}
  assert.equal(providerCalls,0,'The invoice shortcut does not reveal invoice data to an answer provider');
  await assert.rejects(customerContact.handler(context, { token: 'renter-token', accountId: account._id, bookingId: booking._id }), /unauthorized/);
  await assert.rejects(customerContact.handler(context, { token: 'admin-fixture', accountId: other._id, bookingId: booking._id }), /Conversation unavailable/);
  const contactResult = await answer.handler(ctx, { ...args, question: 'What is the customer\'s contact details?' });
  assert.equal(contactResult.answer, 'Account email: first@example.invalid\nAccount phone: Not recorded');
  assert.equal(providerCalls, 0, 'contact details are returned directly without sending them to the model');
  await db.patch(booking._id, { guestEmail: 'booking@example.invalid', guestPhone: '+44 7700 900456' });
  assert.equal((await answer.handler(ctx, { ...args, question: 'What is the booking contact details?' })).answer, 'Booking email: booking@example.invalid\nBooking phone: +44 7700 900456');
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
  assert.equal(providerCalls, 0, 'booking contact data is never sent to the model');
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
  let duplicateDuringLookup;
  const duplicateRaceCtx={...ctx,runQuery:async(ref,request)=>{const value=await ctx.runQuery(ref,request);if(ref==='adminGafferScope.recheck')duplicateDuringLookup=put('accounts',{email:other.email});return value;}};
  assert.equal((await answer.handler(duplicateRaceCtx,{...args,question:`Find customer ${other.email}`})).customerSearchEmail,undefined,'A new duplicate cannot navigate using a stale unique match');await db.delete(duplicateDuringLookup._id);
  let replacementDuringLookup;
  const replacementRaceCtx={...ctx,runQuery:async(ref,request)=>{const value=await ctx.runQuery(ref,request);if(ref==='adminGafferScope.recheck'){await db.patch(other._id,{email:'changed@example.invalid'});replacementDuringLookup=put('accounts',{email:other.email});}return value;}};
  assert.equal((await answer.handler(replacementRaceCtx,{...args,question:`Find customer ${other.email}`})).customerSearchEmail,undefined,'A replacement account cannot inherit a stale unique match');await db.delete(replacementDuringLookup._id);await db.patch(other._id,{email:lookupArgs.email});
  const targetBooking=put('bookings',{accountId:other._id,guestEmail:other.email,status:'confirmed'}),bookingLookup={token:'admin-fixture',accountId:account._id,bookingId:booking._id,targetId:targetBooking._id};
  assert.equal((await findCustomerByBookingId.handler(context,bookingLookup)).email,other.email);
  await assert.rejects(findCustomerByBookingId.handler(context,{...bookingLookup,token:'renter-token'}),/unauthorized/);await assert.rejects(findCustomerByBookingId.handler(context,{...bookingLookup,accountId:other._id}),/Conversation unavailable/);
  assert.equal((await answer.handler(ctx,{...args,question:`Find booking ${targetBooking._id}`})).customerSearchEmail,other.email);
  const raceLookupCtx={...ctx,runQuery:async(ref,request)=>{const value=await ctx.runQuery(ref,request);if(ref==='adminGafferScope.recheck')await db.patch(targetBooking._id,{accountId:account._id});return value;}};
  assert.equal((await answer.handler(raceLookupCtx,{...args,question:`Find booking ${targetBooking._id}`})).customerSearchEmail,undefined,'A changed target owner cannot navigate to the earlier customer');await db.patch(targetBooking._id,{accountId:other._id});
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
  assert(JSON.parse(prompt).availableControls.some(control => control.id === 'refund'));
  const dateQuestion = 'Can I reschedule this rental to 2030-01-15 with current stock, and will verification cover pickup?';
  const dateChecks = [];
  let dateOutcome = { outcome: 'available', verificationCoversPickup: true, start: Date.UTC(2030, 0, 15), end: Date.UTC(2030, 0, 17), checkedAt: 12345 };
  const dateContext = {
    runQuery: async (ref, params) => {
      if (ref === 'rentalOperations.previewAdminGafferDate') { dateChecks.push(params); return dateOutcome; }
      assert(['rentalChat.ownerDraftContext', 'adminGafferScope.recheck'].includes(ref), `Date preview does not call ${ref}`);
      if (ref === 'adminGafferScope.recheck') assert.equal(params.includeArchive, true, 'Verification scope is rechecked before returning results');
      return ctx.runQuery(ref, params);
    },
    runMutation: async () => assert.fail('A date preview cannot change the rental'),
    runAction: async () => assert.fail('A date preview cannot call a provider'),
  };
  const checkedDate = await answer.handler(dateContext, { ...args, question: dateQuestion });
  assert.deepEqual(dateChecks, [{ token: args.token, accountId: account._id, bookingId: booking._id, start: Date.UTC(2030, 0, 15) }]);
  assert.deepEqual(checkedDate.controlIds, ['dates', 'verification']);
  assert.equal(checkedDate.checkedAt, 12345);
  assert.match(checkedDate.answer, /2030-01-15 to 2030-01-17.*recorded verification covers.*No dates or reservations were changed/i);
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
    assert.match(systemPrompt, /not a complete mailbox or email thread/);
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
  assert.deepEqual(sent.rental.requests.customerEmails, { source: 'saved_delivery_records', recipientAttributionNote: 'For all rental and verification emails, address matches do not prove mailbox ownership, delivery or reading. A false or unknown match does not establish that the current account received the email.', checkedKinds: ['payment', 'receipt', 'cancellation', 'cancellation_choice', 'time_change', 'refund_invoice', 'verification_reminder', 'pickup_reminder', 'return_reminder', 'review'], records: [
    { kind: 'receipt', state: 'sent', sentAt: 457, providerDeliveryStatus: 'delivered', recipientMatchesCurrentAccount: false },
    { kind: 'time_change', state: 'failed', sentAt: null, providerDeliveryStatus: null, recipientMatchesCurrentAccount: false },
    { kind: 'refund_invoice', state: 'pending', sentAt: null, providerDeliveryStatus: null, recipientMatchesCurrentAccount: false },
    { kind: 'verification_reminder', state: 'sent', sentAt: 458, providerDeliveryStatus: null, recipientMatchesCurrentAccount: false },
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
  assert.equal(sent.rental.requests.incomplete, true, 'A foreign-account request makes selected-rental history incomplete');
  const { creditReservations, ...checkoutEvidenceWithoutCredits } = sent.rental.checkoutEvidence;
  assert.deepEqual(checkoutEvidenceWithoutCredits, { state: 'recorded_checkout_evidence', recordedAt: 123456, recordedCardAmountPence: 12000, currency: 'GBP', source: 'saved_booking_record', currentProviderStatusChecked: false, refundHistory: { incomplete: false, records: [{ recordedStatus: 'pending', amountPence: 2000, updatedAt: 789, needsReconciliation: false, providerSettlementVerified: false }] }, securityClaims: { source: 'saved_claim_records', incomplete: false, records: [{ kind: 'late', recordedState: 'requires_action', amountPence: 5000, paidPence: null, refundedPence: null, noticeAt: 700, attemptedAt: 710, disputedAt: null, disputeResolvedAt: null, updatedAt: 720, currentProviderStatusChecked: false }] } });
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
