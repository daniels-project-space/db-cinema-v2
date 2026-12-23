const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { gafferQuoteAnchor } = load('shared/gafferQuoteContinuity.ts');
const user = content => ({ role: 'user', content });
const assistant = content => ({ role: 'assistant', content });
const named = text => /\b(?:FX3|A7III|24-70mm)\b/i.test(text);
const fillers = Array.from({ length: 14 }, (_, i) => assistant(`Availability update ${i}`));
const anchor = user('Quote a Sony FX3 from 12 to 14 December');
const select = messages => gafferQuoteAnchor(messages, named, Math.max(0, messages.length - 12));

for (const channel of ['chat', 'email', 'voice']) {
  const messages = [anchor, ...fillers, user('Can you send me the basket link for that kit?')];
  assert.equal(select(messages)?.message, anchor, `${channel}: retain the older quote`);
  assert.equal(select([anchor, ...fillers, user('Pickup at 10am please')])?.message, anchor, `${channel}: retain date clarification`);
  assert.equal(select([anchor, ...fillers, user('My invoice is wrong'), user('Send the basket link')]), null, `${channel}: do not revive an unrelated quote`);
  assert.equal(select([anchor, ...fillers, user('Quote an A7III'), user('Send the basket link')]), null, `${channel}: recent replacement wins`);
  assert.equal(select([anchor, ...fillers, user('How do I reset my password?')]), null, `${channel}: do not infer a quote`);
}
assert.equal(select([anchor, user('Send the basket link')]), null, 'no duplicate anchor inside recent window');
console.log('Gaffer quote continuity checks passed');
