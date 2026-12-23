const assert = require('node:assert/strict');
const { load, db, put, tables, setMock } = require('./lib/rentalTestHarness.cjs');
setMock('@openrouter/ai-sdk-provider', { createOpenRouter: () => () => ({}) });
setMock('ai', { generateObject: async () => { throw Error('A verified proposal uses no generative model'); } });
const now = Date.now();
const ctx = { db, scheduler: { runAfter: async () => {} } };
const account = put('accounts', { email: 'provenance@example.invalid', normalizedEmail: 'provenance@example.invalid', emailVerifiedAt: now });
put('sessions', { token: 'renter-session', accountId: account._id, expiresAt: now + 600000 });
const listing = put('listings', { title: 'Camera' });
const booking = put('bookings', {
  accountId: account._id, guestEmail: account.email, status: 'confirmed', fulfilment: 'pickup', paidConfirmedAt: now,
  idVerifyStatus: 'verified', verificationProvider: 'didit', idVerificationSource: 'didit', idVerifiedAt: now,
  verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' },
  lineItems: [{ listingId: listing._id, title: 'Camera', qty: 1, start: now + 86400000, end: now + 172800000, pickupTime: '09:00', returnTime: '17:00' }],
});
const originalLines = booking.lineItems.map(line => ({ ...line }));
const helper = load('convex/lib/rentalChat.ts');
const chat = load('convex/chat.ts');
const { gafferReply } = load('convex/gaffer.ts');
const rental = load('convex/rentalChat.ts');
process.env.ADMIN_TOKEN = 'provenance-fixture-admin';
const text = 'Recorded scheduled pickup details (not confirmation that the rental can proceed):\n• Camera: nine in the morning.';

(async () => {
  const question = await helper.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'When is my pickup?' });
  const context = await chat._gafferContext.handler(ctx, { accountId: account._id, focusBookingId: booking._id });
  assert.equal(context.booking.handoverReady, true);
  assert.equal(await chat._postBot.handler(ctx, { accountId: account._id, bookingId: booking._id, replyTo: question, generation: context.gafferGeneration, replyEvidence: context.replyEvidence, text, meta: { scheduleDisclosureV1: 'forged', renterAction: { kind: 'handover', handoverKind: 'pickup' } } }), true);
  const stored = tables.get('messages').find(message => message.sender === 'bot' && message.text === text);
  assert.ok(stored?.meta?.scheduleDisclosureV1, 'A server-side witness is stored for the schedule reply');
  assert.notEqual(stored.meta.scheduleDisclosureV1, 'forged', 'Caller metadata cannot choose the witness');
  const thread = () => chat.myThread.handler(ctx, { token: 'renter-session', bookingId: booking._id });
  const page = async () => (await rental.messages.handler(ctx, { token: 'renter-session', bookingId: booking._id, paginationOpts: { numItems: 30, cursor: null } })).page;
  for (const messages of [await thread(), await page()]) {
    const projected = messages.find(message => message._id === stored._id);
    assert.equal(projected.text, text, 'The same cleared schedule remains readable');
    assert.doesNotMatch(JSON.stringify(projected), /scheduleDisclosureV1|09:00/, 'The witness and its raw fingerprint are private');
  }
  assert.match((await rental.mine.handler(ctx, { token: 'renter-session' })).find(row => row._id === booking._id).lastMessage, /nine in the morning/, 'The cleared rental preview may show its current message');
  await db.patch(booking._id, { lineItems: [{ ...booking.lineItems[0], pickupTime: '10:00' }] });
  const changedPreview = (await rental.mine.handler(ctx, { token: 'renter-session' })).find(row => row._id === booking._id).lastMessage;
  assert.doesNotMatch(changedPreview, /nine in the morning/, 'The rental-list preview uses the source message witness after a time change');
  assert.match(changedPreview, /current schedule/i);
  await db.patch(booking._id, { lineItems: originalLines.map(line => ({ ...line })) });
  const secondQuestion = await helper.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'Is a battery included?' });
  const secondContext = await chat._gafferContext.handler(ctx, { accountId: account._id, focusBookingId: booking._id });
  assert.equal(await chat._postBot.handler(ctx, { accountId: account._id, bookingId: booking._id, replyTo: secondQuestion, generation: secondContext.gafferGeneration, replyEvidence: secondContext.replyEvidence, text: 'A battery is included.', meta: { scheduleDisclosureV1: 'forged' } }), true);
  const unrelatedPosted = tables.get('messages').find(message => message.sender === 'bot' && message.text === 'A battery is included.');
  assert.equal(unrelatedPosted.meta?.scheduleDisclosureV1, undefined, 'Caller metadata cannot label an unrelated message as schedule-dependent');
  const thirdQuestion = await helper.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'Show the rental details.' });
  const thirdContext = await chat._gafferContext.handler(ctx, { accountId: account._id, focusBookingId: booking._id });
  assert.equal(await chat._postBot.handler(ctx, { accountId: account._id, bookingId: booking._id, replyTo: thirdQuestion, generation: thirdContext.gafferGeneration, replyEvidence: thirdContext.replyEvidence, text: 'Here are the details.', meta: { details: { note: '09:00' } } }), true);
  const metadataOnly = tables.get('messages').find(message => message.sender === 'bot' && message.text === 'Here are the details.');
  assert.ok(metadataOnly.meta.scheduleDisclosureV1, 'A saved clock in structured metadata also receives a server witness');
  const fourthQuestion = await helper.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'Please repeat pickup.' });
  assert.equal(await chat._postBot.handler(ctx, { accountId: account._id, bookingId: booking._id, replyTo: fourthQuestion, generation: thirdContext.gafferGeneration, text }), true);
  const missingEvidence = tables.get('messages').find(message => message.sender === 'bot' && /can’t safely confirm the current handover/i.test(message.text));
  assert.ok(missingEvidence, 'A schedule-dependent reply without current evidence fails closed');
  assert.doesNotMatch(JSON.stringify(missingEvidence), /nine in the morning|scheduleDisclosureV1/);
  // A verified, renter-submitted extension proposal remains their own choice
  // even when its clock happens to equal the old booked return clock.
  await db.patch(booking._id, { idVerifyStatus: 'required' });
  const proposed = put('booking_change_requests', { accountId: account._id, bookingId: booking._id, type: 'extend', status: 'pending', requestedReturnTime: '17:00' });
  const proposedSource = await helper.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'Extension request', meta: { kind: 'extension_request', requestId: proposed._id, returnTime: '17:00' } });
  const proposedQuestion = await helper.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'What time did I propose for the extension?' });
  const proposedContext = await chat._gafferContext.handler(ctx, { accountId: account._id, focusBookingId: booking._id });
  assert.equal(proposedContext.booking.pendingExtension.renterProposedReturnTime, '17:00', 'The exact renter proposal is proved');
  const proposalReply = 'You requested 17:00 for the extension. It is not confirmed or approved.';
  const realGaffer = {
    ...ctx,
    runQuery: async (ref, args) => { assert.equal(ref, 'chat._gafferContext'); return chat._gafferContext.handler(ctx, args); },
    runMutation: async (ref, args) => { assert.equal(ref, 'chat._postBot'); return chat._postBot.handler(ctx, args); },
  };
  await gafferReply.handler(realGaffer, { accountId: account._id, bookingId: booking._id, messageId: proposedQuestion });
  assert(tables.get('messages').some(message => message.sender === 'bot' && message.text === proposalReply), 'A proposal must not be mistaken for a booked handover merely because the clocks coincide');
  const raceQuestion = await helper.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'What return time did I request for the extension?' });
  let stalePosted;
  const racedGaffer = { ...realGaffer, runMutation: async (ref, args) => {
    assert.equal(ref, 'chat._postBot');
    const source = await db.get(proposedSource);
    await db.patch(proposedSource, { meta: { ...source.meta, returnTime: '18:00' } });
    stalePosted = await chat._postBot.handler(ctx, args);
    return stalePosted;
  } };
  const beforeRace = tables.get('messages').filter(message => message.sender === 'bot' && message.text === proposalReply).length;
  await gafferReply.handler(racedGaffer, { accountId: account._id, bookingId: booking._id, messageId: raceQuestion });
  assert.equal(stalePosted, false, 'A proposal changed during generation blocks the deterministic reply');
  assert.equal(tables.get('messages').filter(message => message.sender === 'bot' && message.text === proposalReply).length, beforeRace, 'A stale proposal is not posted');
  const source = await db.get(proposedSource);
  await db.patch(proposedSource, { meta: { ...source.meta, returnTime: '17:00' } });
  const forgedQuestion = await helper.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'What time did I propose for the extension?' });
  const forgedContext = await chat._gafferContext.handler(ctx, { accountId: account._id, focusBookingId: booking._id });
  const proposalCopies = tables.get('messages').filter(message => message.sender === 'bot' && message.text === proposalReply).length;
  assert.equal(await chat._postBot.handler(ctx, { accountId: account._id, bookingId: booking._id, replyTo: forgedQuestion, generation: forgedContext.gafferGeneration, replyEvidence: forgedContext.replyEvidence, text: proposalReply, meta: { note: '17:00' } }), true);
  assert.equal(tables.get('messages').filter(message => message.sender === 'bot' && message.text === proposalReply).length, proposalCopies, 'The proposal exception never carries arbitrary structured metadata');
  const modelText = 'Your extension return time is 17:00; it is confirmed.';
  const modelQuestion = await helper.postRentalMessage(ctx, { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'Tell me the schedule.' });
  const modelContext = await chat._gafferContext.handler(ctx, { accountId: account._id, focusBookingId: booking._id });
  assert.equal(await chat._postBot.handler(ctx, { accountId: account._id, bookingId: booking._id, replyTo: modelQuestion, generation: modelContext.gafferGeneration, replyEvidence: modelContext.replyEvidence, text: modelText }), true);
  assert(!tables.get('messages').some(message => message.sender === 'bot' && message.text === modelText), 'An arbitrary booked-schedule claim stays gated');
  await db.delete(proposed._id);
  await db.patch(booking._id, { idVerifyStatus: 'verified' });
  const owner = put('messages', { accountId: account._id, bookingId: booking._id, sender: 'owner', text: 'I can help with your pickup at nine.', at: now + 1 });
  const renter = put('messages', { accountId: account._id, bookingId: booking._id, sender: 'renter', text: 'I proposed nine for pickup.', at: now + 2 });
  const unrelated = put('messages', { accountId: account._id, bookingId: booking._id, sender: 'bot', text: 'Your camera includes a battery.', at: now + 3 });
  await db.patch(booking._id, { lineItems: [{ ...booking.lineItems[0], pickupTime: '10:00' }] });
  for (const messages of [await thread(), await page()]) {
    const projected = messages.find(message => message._id === stored._id);
    assert.match(projected.text, /current schedule/i, 'A changed schedule hides the previous witnessed message');
    assert.doesNotMatch(JSON.stringify(projected), /nine in the morning|scheduleDisclosureV1|09:00/);
    assert.doesNotMatch(JSON.stringify(messages.find(row => row._id === metadataOnly._id)), /09:00|scheduleDisclosureV1/, 'A changed schedule also hides old clocks in structured metadata');
    for (const message of [owner, renter, unrelated]) assert.equal(messages.find(row => row._id === message._id).text, message.text, 'Human and unrelated bot history remains unchanged');
  }
  await db.patch(booking._id, { lineItems: originalLines.map(line => ({ ...line })), idVerifyStatus: 'required' });
  for (const messages of [await thread(), await page()]) assert.match(messages.find(message => message._id === stored._id).text, /current schedule/i, 'Revoked verification hides the witnessed schedule');
  const adminPage = await rental.messages.handler(ctx, { token: process.env.ADMIN_TOKEN, admin: true, accountId: account._id, bookingId: booking._id, paginationOpts: { numItems: 30, cursor: null } });
  assert.equal(adminPage.page.find(message => message._id === stored._id).text, text, 'Admins retain the original record after clearance is revoked');
  assert.equal(tables.get('messages').find(message => message._id === stored._id).text, text, 'Projection never mutates the stored message');
  const legacy = put('bookings', { accountId: account._id, guestEmail: account.email, status: 'pending_verification',
    fulfilment: 'pickup', start: now + 86400000, end: now + 172800000, pickupTime: '10:15', returnTime: '18:30' });
  const legacyQuestion = await helper.postRentalMessage(ctx, { accountId: account._id, bookingId: legacy._id, sender: 'renter', text: 'When is my pickup?' });
  const legacyContext = await chat._gafferContext.handler(ctx, { accountId: account._id, focusBookingId: legacy._id });
  assert.equal(await chat._postBot.handler(ctx, { accountId: account._id, bookingId: legacy._id, replyTo: legacyQuestion,
    generation: legacyContext.gafferGeneration, replyEvidence: legacyContext.replyEvidence,
    text: 'Your pickup is at 10:15 at The Grand Building. Call +44 7933 019849.' }), true);
  const legacyReply = tables.get('messages').filter(message => message.bookingId === legacy._id && message.sender === 'bot').at(-1);
  assert.match(legacyReply.text, /10:15/, 'Legacy bookings retain their selected pickup time');
  assert.match(legacyReply.text, /not confirmation/i, 'A selected time does not imply the pending booking is approved');
  assert.doesNotMatch(legacyReply.text, /Grand Building|7933/, 'The pending legacy booking cannot disclose the address or phone');
  console.log('PASS server-minted Gaffer schedule provenance and non-destructive renter projection');
})().catch(error => { console.error(error); process.exitCode = 1; });
