const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { retryVisibleChatRead } = load('src/lib/chatReadRetry.ts');

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  let attempts = 0;
  let marked = 0;
  retryVisibleChatRead(async () => {
    if (++attempts < 3) throw Error('temporary failure');
  }, () => marked++, [1, 1, 1]);
  await wait(30);
  assert.equal(attempts, 3, 'a visible unread message retries transient failures');
  assert.equal(marked, 1, 'success is recorded once');

  attempts = 0;
  retryVisibleChatRead(async () => { attempts++; throw Error('persistent failure'); }, () => marked++, [1, 1]);
  await wait(30);
  assert.equal(attempts, 3, 'persistent failure stops after bounded retries');
  assert.equal(marked, 1, 'failure never claims the message was read');

  attempts = 0;
  const cancel = retryVisibleChatRead(async () => { attempts++; throw Error('offline'); }, () => marked++, [10]);
  await wait(1);
  cancel();
  await wait(30);
  assert.equal(attempts, 1, 'switching conversation cancels scheduled retries');

  let finish;
  const cancelPending = retryVisibleChatRead(() => new Promise(resolve => { finish = resolve; }), () => marked++);
  cancelPending();
  finish();
  await wait(1);
  assert.equal(marked, 1, 'late success cannot mark a different conversation read');
  console.log('Chat read retries: bounded, visibility-scoped, and safe on late success.');
})().catch(error => { console.error(error); process.exitCode = 1; });
