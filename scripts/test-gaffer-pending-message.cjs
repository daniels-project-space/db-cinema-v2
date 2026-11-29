const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { reconcileGafferPendingMessage } = load('src/lib/gafferPendingMessage.ts');
const pending = { role: 'user', content: 'My question', pending: true, pendingRequestId: 'request-1' };
const answer = { id: 'answer-1', role: 'assistant', content: 'The answer' };
assert.deepEqual(reconcileGafferPendingMessage([pending, answer], 'request-1', 'question-1'), [
  { ...pending, id: 'question-1', pending: false, pendingRequestId: undefined }, answer,
], 'a late send response updates its own pending question, never the newer answer');
const saved = { id: 'question-1', role: 'user', content: 'My question' };
assert.deepEqual(reconcileGafferPendingMessage([saved, answer, pending], 'request-1', 'question-1'), [saved, answer], 'a subscription that arrives first removes the duplicate optimistic question');
assert.deepEqual(reconcileGafferPendingMessage([saved, answer], 'request-1', 'question-1'), [saved, answer], 'an already hydrated thread remains unchanged');
assert.deepEqual(reconcileGafferPendingMessage([{ ...pending, pendingRequestId: 'request-2' }, answer], 'request-1', 'question-1'), [{ ...pending, pendingRequestId: 'request-2' }, answer], 'another send is never rewritten');
console.log('PASS Gaffer pending-message reconciliation: response/subscription ordering, replay and request isolation.');
