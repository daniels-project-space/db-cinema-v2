const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const source = fs.readFileSync('src/components/gaffer/useGafferTools.ts', 'utf8');
const fragment = source.slice(source.indexOf('      send_follow_up: async'), source.indexOf('      /**\n       * "Want an account?'));
const code = ts.transpileModule('({' + fragment + '})', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
let turn = 0, calls = [], resolve, mode = 'deferred';
const sandbox = {
  basketActionGuard: (session) => { const captured = turn; return () => captured === turn && (session?.() ?? true); },
  voiceFollowUps: { current: new Map() },
  account: { token: 'test-token', me: { email: 'renter@example.invalid', name: 'Renter' } },
  crypto: require('node:crypto').webcrypto,
  api: { followUp: { send: 'send' } },
  convex: { action: (_, request) => {
    calls.push(request);
    if (mode === 'retry' && calls.length === 1) return Promise.reject(Error('connection lost'));
    if (mode === 'retry') return Promise.resolve('Sent');
    return new Promise(r => { resolve = r; });
  } },
};
const send = vm.runInNewContext(code, sandbox).send_follow_up;
(async () => {
  const draft = { summary: 'Your quote', subject: 'Quote' };
  assert.match(await send(draft, () => false), /No new follow-up/);
  assert.equal(calls.length, 0);
  assert.match(await send({ ...draft, email: 'other@example.invalid' }), /only send/);
  const a = send(draft), b = send(draft);
  assert.equal(calls.length, 1, 'concurrent duplicates share one delivery');
  resolve('Sent');
  assert.equal(await a, 'Sent'); assert.equal(await b, 'Sent');
  assert.equal(await send(draft), 'Sent');
  assert.equal(calls.length, 1, 'completed duplicate does not resend');
  const stale = send({ summary: 'Another quote' });
  assert.equal(calls.length, 2);
  turn++; resolve('Sent');
  assert.match(await stale, /caller moved on/);
  sandbox.voiceFollowUps.current.clear(); calls = []; mode = 'retry';
  assert.equal(await send(draft), 'Sent');
  assert.equal(calls.length, 2);
  assert.match(calls[0].requestKey, /^[a-f0-9]{24}$/);
  assert.equal(calls[0].requestKey, calls[1].requestKey);
  sandbox.voiceFollowUps.current.clear(); calls = [];
  sandbox.convex.action = (_, request) => { calls.push(request); turn++; return Promise.reject(Error('connection lost')); };
  assert.match(await send(draft), /caller moved on/);
  assert.equal(calls.length, 1, 'stale turn cannot retry');
  console.log('PASS voice follow-up turn guards, deduplication and stable retry keys');
})().catch(error => { console.error(error); process.exitCode = 1; });
