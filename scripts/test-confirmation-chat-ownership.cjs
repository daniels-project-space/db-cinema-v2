const assert = require('node:assert/strict');
const { load, db, put, setMock } = require('./lib/rentalTestHarness.cjs');
let modelSystem = '';
setMock('@openrouter/ai-sdk-provider', { createOpenRouter: () => () => ({}) });
setMock('ai', { generateObject: async ({ system }) => {
  modelSystem = system;
  return { object: { reply: 'Your booking includes an FX3 camera and two 24–70 lenses.', handoff: false, offerCredit: false, resolved: true } };
} });
const chat = load('convex/chat.ts');
const rental = load('convex/rentalChat.ts');
const notify = load('convex/notify.ts');
const gaffer = load('convex/gaffer.ts');
const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (_, ref, args) => scheduled.push({ ref, args }) } };
const owner = put('accounts', { email: 'owner@example.invalid', normalizedEmail: 'owner@example.invalid', emailVerifiedAt: Date.now() });
const stranger = put('accounts', { email: 'stranger@example.invalid', normalizedEmail: 'stranger@example.invalid', emailVerifiedAt: Date.now() });
put('normalized_account_email_migrations', { key: 'accounts-v1', complete: true });
put('sessions', { token: 'owner', accountId: owner._id, expiresAt: Date.now() + 600000 });
put('sessions', { token: 'stranger', accountId: stranger._id, expiresAt: Date.now() + 600000 });
const camera = put('listings', { title: 'FX3 camera', reviewedImageUrls: ['https://example.invalid/fx3.jpg'] });
const lens = put('listings', { title: '24–70 lens', reviewedImageUrls: ['https://example.invalid/lens.jpg'] });
const firstStart = Date.now() + 86400000;
const booking = put('bookings', {
  accountId: owner._id, guestEmail: owner.email, status: 'confirmed', paidConfirmedAt: Date.now(), handoverEmailAllowed:true,
  verificationProvider: 'didit', idVerifyStatus: 'verified', idVerificationSource: 'didit',
  idVerifiedAt: Date.now(), verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' },
  pickupTime: '10:00', returnTime: '17:00', lineItems: [
    { listingId: camera._id, title: camera.title, qty: 1, start: firstStart, end: firstStart + 86400000, lineTotal: 80 },
    { listingId: lens._id, title: lens.title, qty: 2, start: firstStart + 86400000, end: firstStart + 172800000, pickupTime: '12:00', returnTime: '16:00', lineTotal: 40 },
  ], subtotal: 120, total: 120, depositAmount: 0,
});
const other = put('bookings', { accountId: owner._id, guestEmail: owner.email, status: 'confirmed', lineItems: [{ title: 'Different rental microphone', qty: 1, start: firstStart, end: firstStart + 86400000 }] });

(async () => {
  const originalAppUrl = process.env.APP_URL;
  process.env.APP_URL = 'https://example.invalid/';
  const email = await notify.verificationEmail.handler({
    runQuery: async (ref) => ref === 'settings.pickupAddress' ? { businessAddress: '' } : ref === 'diditShadow.bookingSourceAllowed' ? true : booking,
    runAction: async () => ({ attachments: [{ filename: 'invoice.pdf', content: 'fixture' }] }),
  }, { bookingId: booking._id, status: 'verified', prepareOnly: true });
  assert(email, 'confirmation is prepared for a verified booking');
  assert(email.html.includes(`/account?rental=${booking._id}#chat`), 'the email opens the exact booking without an access token');
  assert(email.html.includes(`https://example.invalid/account?rental=${booking._id}#chat`), 'a trailing slash in APP_URL cannot break the confirmation chat link');
  assert.match(email.html,/Gaffer can use this rental’s details and equipment list/,'The confirmed renter learns what Gaffer can help with');
  const legacy = await notify.bookingAlert.handler({runQuery:async ref=>ref==='diditShadow.bookingSourceAllowed'?true:booking},{bookingId:booking._id,prepareOnly:true});
  assert.match(legacy.html,/Gaffer can use this rental’s details and equipment list/,'Legacy confirmed-booking emails provide the same explanation');
  assert(legacy.html.includes(`/account?rental=${booking._id}#chat`),'Legacy email opens the same authenticated booking conversation');
  assert(legacy.html.includes(`https://example.invalid/account?rental=${booking._id}#chat`),'Legacy confirmations normalize the same chat link');
  if (originalAppUrl === undefined) delete process.env.APP_URL; else process.env.APP_URL = originalAppUrl;
  const unverified={...booking,status:'pending_verification',idVerifyStatus:'processing'};
  assert.equal(await notify.bookingAlert.handler({runQuery:async()=>unverified},{bookingId:booking._id,prepareOnly:true}),null,'Unverified bookings never get the confirmed-rental email');
  assert.equal(await rental.getConversation.handler(ctx, { token: 'stranger', bookingId: booking._id }), null, 'forwarding the link grants no ownership');
  await assert.rejects(chat.send.handler(ctx, { token: 'stranger', bookingId: booking._id, text: 'Can I see the kit?' }), /not found|unauthorized|rental/i, 'a foreign account cannot write into the linked conversation');
  const conversation = await rental.getConversation.handler(ctx, { token: 'owner', bookingId: booking._id });
  assert.deepEqual(conversation.items.map(item => item.title), [camera.title, lens.title]);
  const { paymentLinkSafeMessage } = load("convex/lib/deliveryPaymentMessage.ts");
  const confirmation = { sender:"system",bookingId:booking._id,meta:{kind:"booking_confirmation",bookingId:booking._id,invoiceAvailable:true} };
  assert.equal((await paymentLinkSafeMessage(ctx,confirmation,booking)).meta.invoiceAvailable,true);
  assert.equal((await paymentLinkSafeMessage(ctx,confirmation,{...booking,status:"pending_verification"})).meta.invoiceAvailable,undefined);
  assert.equal((await paymentLinkSafeMessage(ctx,confirmation,{...booking,checkoutSubstitutionStockPending:true})).meta.invoiceAvailable,undefined);
  assert.equal((await paymentLinkSafeMessage(ctx,confirmation,{...booking,priceAdjustmentCharges:[{}]})).meta.invoiceAvailable,undefined);
  assert.equal((await paymentLinkSafeMessage(ctx,confirmation,other)).meta.invoiceAvailable,undefined);
  assert.equal((await paymentLinkSafeMessage(ctx,{...confirmation,confirmationSuperseded:true},booking)).meta.invoiceAvailable,undefined);
  for (const status of ["returned","cancelled"])
    assert.equal((await paymentLinkSafeMessage(ctx,{...confirmation,confirmationSuperseded:true},{...booking,status})).meta.invoiceAvailable,true);
  const sent = await chat.send.handler(ctx, { token: 'owner', bookingId: booking._id, text: 'What is in my booking?', requestId: 'confirmation-test-message-0001' });
  assert.equal(sent.handledByHuman, false);
  assert(scheduled.some(job => job.args.bookingId === booking._id && job.args.messageId === sent.messageId), 'the first message schedules the exact rental for Gaffer');
  const facts = await chat._gafferContext.handler(ctx, { accountId: owner._id, focusBookingId: booking._id });
  assert.equal(facts.booking.returnStatementIssued,false);
  const issuedAt = Date.now() - 1000;
  for (const [status, issued, expected] of [["returned",issuedAt,true],["returned",undefined,false],["returned",Date.now()+60_000,false],["active",issuedAt,false]]) {
    await db.patch(booking._id,{status,returnStatement:{issuedAt:issued}});
    const documentFacts = await chat._gafferContext.handler(ctx,{accountId:owner._id,focusBookingId:booking._id});
    assert.equal(documentFacts.booking.returnStatementIssued,expected);
  }
  await db.patch(booking._id,{status:"confirmed",returnStatement:undefined});
  assert.deepEqual(facts.booking.items.map(item => [item.title, item.qty]), [[camera.title, 1], [lens.title, 2]], 'Gaffer sees all and only the linked rental items');
  assert.deepEqual(facts.booking.items.map(item => [item.pickupTime, item.returnTime]), [['10:00', '17:00'], ['12:00', '16:00']], 'per-item times override booking defaults');
  assert(facts.messages.some(message => message._id === sent.messageId && message.text === 'What is in my booking?'));
  assert(!JSON.stringify(facts.booking.items).includes('Different rental microphone'));
  await assert.rejects(chat._gafferContext.handler(ctx, { accountId: stranger._id, focusBookingId: booking._id }), /not found|unauthorized|rental/i, 'internal context enforces booking ownership too');
  process.env.OPENROUTER_API_KEY = 'isolated-fixture-no-provider-call';
  const posts = [];
  await gaffer.gafferReply.handler({
    runQuery: async (ref, args) => {
      assert.equal(ref, 'chat._gafferContext');
      return chat._gafferContext.handler(ctx, args);
    },
    runMutation: async (ref, args) => {
      assert.equal(ref, 'chat._postBot');
      posts.push(args);
      return true;
    },
  }, { accountId: owner._id, bookingId: booking._id, messageId: sent.messageId });
  assert.match(modelSystem, /FX3 camera/);
  assert.match(modelSystem, /24–70 lens/);
  assert.match(modelSystem, /"pickupTime":"12:00"/);
  assert.match(modelSystem, /"returnTime":"16:00"/);
  assert.match(modelSystem, /overall range does not mean every item shares the same dates or times/);
  assert.doesNotMatch(modelSystem, /Different rental microphone/, 'the Gaffer model receives the linked booking, not the other rental');
  assert.equal(posts[0].bookingId, booking._id);
  assert.equal(posts[0].replyTo, sent.messageId);
  assert.match(posts[0].text, /FX3 camera and two 24–70 lenses/);
  for (const scenario of [
    { fulfilment: 'delivery', deliveryLegs: 'one_way', expected: /one-way delivery/, legs: 'one_way' },
    { fulfilment: 'delivery', deliveryLegs: 'round_trip', expected: /delivery and collection/, legs: 'round_trip' },
    { fulfilment: 'pickup', deliveryLegs: undefined, expected: /the customer collects it themselves/, legs: 'pickup' },
    { fulfilment: undefined, deliveryLegs: undefined, expected: /not recorded; do not assume pickup or delivery/, legs: null },
    { fulfilment: 'invalid', deliveryLegs: undefined, expected: /not recorded; do not assume pickup or delivery/, legs: null },
  ]) {
    await db.patch(booking._id, { fulfilment: scenario.fulfilment, deliveryLegs: scenario.deliveryLegs, deliveryFee: 18 });
    const deliveryFacts = await chat._gafferContext.handler(ctx, { accountId: owner._id, focusBookingId: booking._id });
    assert.equal(deliveryFacts.booking.delivery.legs, scenario.legs);
    assert(!JSON.stringify(deliveryFacts.booking).includes('Different rental microphone'));
    modelSystem = '';
    await gaffer.gafferReply.handler({
      runQuery: async (ref, args) => {
        assert.equal(ref, 'chat._gafferContext');
        return chat._gafferContext.handler(ctx, args);
      },
      runMutation: async () => true,
    }, { accountId: owner._id, bookingId: booking._id, messageId: sent.messageId });
    assert.match(modelSystem, scenario.expected, 'Gaffer gets the selected booking’s real fulfilment, not an inferred option');
    assert.match(modelSystem, /FX3 camera/);
    assert.doesNotMatch(modelSystem, /Different rental microphone/);
  }
  const originalLines = booking.lineItems;
  await db.patch(booking._id, {
    agreementDocs: [{ kind: 'cancellation', version: '2026-11-v26' }],
    pickupTime: '01:30',
    lineItems: [{ ...originalLines[0], start: Date.UTC(2027, 2, 28), end: Date.UTC(2027, 2, 29), pickupTime: '01:30' }],
  });
  const uncertainCancellation = await chat._gafferContext.handler(ctx, { accountId: owner._id, focusBookingId: booking._id });
  assert.equal(uncertainCancellation.booking.cancellation.policy, null, 'a nonexistent London pickup time cannot produce a guessed refund window');
  await db.patch(booking._id, { lineItems: originalLines, pickupTime: '10:00' });
  await db.patch(booking._id,{status:"returned",returnStatement:{issuedAt}});
  const documentRequest = await chat.send.handler(ctx, { token:"owner", bookingId:booking._id, text:"Can I download my return statement?", requestId:"return-document-test-0001" });
  await gaffer.gafferReply.handler({
    runQuery: async (_,args) => chat._gafferContext.handler(ctx,args),
    runMutation: async (_,args) => chat._postBot.handler(ctx,args),
  }, {accountId:owner._id,bookingId:booking._id,messageId:documentRequest.messageId});
  const widgetHistory = () => chat.myThread.handler(ctx,{token:"owner",bookingId:booking._id});
  const rentalHistory = async () => (await rental.messages.handler(ctx,{token:"owner",bookingId:booking._id,paginationOpts:{numItems:10,cursor:null}})).page;
  for (const read of [widgetHistory,rentalHistory]) {
    const reply = (await read()).find(row => row.meta?.kind === "gaffer_return_statement");
    assert.equal(reply?.returnStatementReady,true);
    assert.equal(reply?.meta.issuedAt,issuedAt);
    assert.doesNotMatch(reply.text,/\/api\/invoice|token=/);
  }
  await db.patch(booking._id,{returnStatement:{issuedAt:issuedAt+1}});
  for (const read of [widgetHistory,rentalHistory])
    assert.equal((await read()).find(row => row.meta?.kind === "gaffer_return_statement")?.returnStatementReady,undefined);
  const wrongRental = load("convex/lib/returnStatementDelivery.ts").isCurrentReturnStatementMessage;
  assert.equal(wrongRental(booking,{bookingId:other._id,sender:"bot",meta:{kind:"gaffer_return_statement",issuedAt:issuedAt+1}},Date.now()),false);
  const invoiceRequest = await chat.send.handler(ctx,{token:"owner",bookingId:booking._id,text:"Can I download my invoice?",requestId:"invoice-document-test-0001"});
  await gaffer.gafferReply.handler({
    runQuery: async (_,args) => chat._gafferContext.handler(ctx,args),
    runMutation: async (_,args) => chat._postBot.handler(ctx,args),
  },{accountId:owner._id,bookingId:booking._id,messageId:invoiceRequest.messageId});
  for (const read of [widgetHistory,rentalHistory]) {
    const reply = (await read()).find(row => row.meta?.kind === "gaffer_rental_invoice");
    assert.equal(reply?.meta.bookingId,booking._id);
    assert.equal(reply?.meta.invoiceAvailable,true);
    assert.doesNotMatch(reply.text,/\/api\/invoice|token=/);
  }
  await db.patch(booking._id,{priceAdjustmentCharges:[{}]});
  for (const read of [widgetHistory,rentalHistory])
    assert.equal((await read()).find(row => row.meta?.kind === "gaffer_rental_invoice")?.meta.invoiceAvailable,undefined);
  assert.equal((await paymentLinkSafeMessage(ctx,{sender:"bot",bookingId:other._id,meta:{kind:"gaffer_rental_invoice",bookingId:booking._id,invoiceAvailable:true}},booking)).meta.invoiceAvailable,undefined);
  assert.notEqual(other._id, booking._id);
  console.log('PASS confirmation email link, ownership and first-message Gaffer context for a multi-item rental; no messages sent externally.');
})().catch(error => { console.error(error); process.exitCode = 1; });
