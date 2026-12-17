const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { prepareQuotedCart } = load('convex/voice.ts');
const original = process.env.VOICE_WEBHOOK_SECRET;
const input = { secret: 'fixture-secret', leadId: 'contact_messages:1', email: 'renter@example.invalid', shareKey: 'a'.repeat(43), lines: [{ listingId: 'listings:1', start: 2000000000000, end: 2000086400000 }] };

(async () => {
  try {
    process.env.VOICE_WEBHOOK_SECRET = 'fixture-secret';
    let lead = { routedTo: 'voice-inquiry', email: 'Renter@example.invalid', message: 'New rental enquiry\nLooking for a camera for next week.' };
    const writes = [];
    const ctx = { runQuery: async () => lead, runMutation: async (ref, args) => { writes.push({ ref, args }); } };
    await assert.rejects(() => prepareQuotedCart.handler(ctx, { ...input, secret: 'wrong' }), /Unauthorized/);
    await assert.rejects(() => prepareQuotedCart.handler(ctx, { ...input, email: 'other@example.invalid' }), /recipient/);
    lead = null;
    await assert.rejects(() => prepareQuotedCart.handler(ctx, input), /recipient/);
    assert.equal(writes.length, 0);
    lead = { routedTo: 'voice-inquiry', email: 'Renter@example.invalid', message: 'New rental enquiry\nLooking for a camera for next week.' };
    assert.deepEqual(await prepareQuotedCart.handler(ctx, input), { ok: true });
    assert.equal(writes[0].ref, 'checkoutCartData.create');
    assert.equal(writes[0].args.email, 'renter@example.invalid');
    assert.deepEqual(writes[0].args.lines, input.lines);
    console.log('PASS voice quoted cart: secret, saved-lead recipient and shared cart boundary. Synthetic only.');
  } finally {
    if (original === undefined) delete process.env.VOICE_WEBHOOK_SECRET; else process.env.VOICE_WEBHOOK_SECRET = original;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
