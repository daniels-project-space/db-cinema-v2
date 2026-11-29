const assert = require('node:assert/strict');
const { db, docs, load, put, setMock } = require('./lib/rentalTestHarness.cjs');
let account = { _id: 'accounts:owner', email: 'renter@example.invalid', emailVerifiedAt: 100 };
setMock('./lib/rentalChat', { accountForToken: async (_ctx, token, expiry) => token === 'session' && expiry ? account : null });
const inbox = load('convex/emailInbox.ts');
const auth = { token: 'session', accountId: 'accounts:owner' };
const args = { auth, email: 'renter@example.invalid', name: 'Renter', subject: 'Follow-up', text: 'Your quote.', replyKey: 'abcdef0123456789abcdef01' };

(async () => {
  process.env.INBOUND_REPLY_ADDRESS = 'support@resend-inbox.example.invalid';
  let sends = 0;
  let revokeBeforeDispatch = false;
  const context = {
    runMutation: async (ref, input) => {
      const name = String(ref).split('.').pop();
      const result = await inbox[name].handler({ db }, input);
      if (name === 'prepareGafferFollowUp' && revokeBeforeDispatch) account = null;
      return result;
    },
    runQuery: async (ref, input) => inbox[String(ref).split('.').pop()].handler({ db }, input),
    runAction: async () => { sends++; return { sent: true }; },
  };

  account = null;
  await assert.rejects(inbox.prepareGafferFollowUp.handler({ db }, args), /authorization expired/i);
  assert.equal(sends, 0);
  account = { _id: 'accounts:owner', email: args.email, emailVerifiedAt: 100 };
  revokeBeforeDispatch = true;
  assert.deepEqual(await inbox.sendGafferFollowUp.handler(context, args), { ok: false, authorizationExpired: true });
  assert.equal(sends, 0, 'revocation before provider handoff prevents delivery');
  const outbound = [...docs.values()].find(row => row.providerId === `out:gaffer-follow-up:${args.replyKey}`);
  assert.equal(outbound.state, 'failed');
  assert(!JSON.stringify(outbound).includes('session'), 'session token is never persisted');
  await assert.rejects(inbox.sendGafferFollowUp.handler(context, args), /authorization expired/i);
  account = { _id: 'accounts:owner', email: 'new@example.invalid', emailVerifiedAt: 100 };
  await assert.rejects(inbox.sendGafferFollowUp.handler(context, args), /authorization expired/i);
  account = { _id: 'accounts:other', email: args.email, emailVerifiedAt: 100 };
  await assert.rejects(inbox.sendGafferFollowUp.handler(context, { ...args, auth: { ...auth, accountId: account._id } }), /does not match/i);
  account = { _id: 'accounts:owner', email: args.email, emailVerifiedAt: 100 };
  revokeBeforeDispatch = false;
  const claimed = await inbox.prepareGafferFollowUp.handler({ db }, args);
  assert.equal(claimed.state, 'claimed', 'safe pre-dispatch failure can be retried after reauthorization');
  assert.equal(await inbox.beginFollowUpDispatch.handler({ db }, { auth, email: args.email, threadId: claimed.threadId, outboundId: claimed.outboundId, claimToken: claimed.claimToken }), 'ready');
  assert.equal(await inbox.beginFollowUpDispatch.handler({ db }, { auth, email: args.email, threadId: claimed.threadId, outboundId: claimed.outboundId, claimToken: claimed.claimToken }), 'stale', 'dispatch can begin only once');
  const staleClaim = 'previous-worker';
  assert.deepEqual(await inbox.failGafferFollowUp.handler({ db }, { outboundId: claimed.outboundId, claimToken: staleClaim, error: 'stale failure' }), { ok: false });
  assert.deepEqual(await inbox.markGafferFollowUpUncertain.handler({ db }, { outboundId: claimed.outboundId, claimToken: staleClaim, error: 'stale uncertainty' }), { state: 'stale' });
  assert.deepEqual(await inbox.finishGafferFollowUp.handler({ db }, { threadId: claimed.threadId, outboundId: claimed.outboundId, claimToken: staleClaim, text: args.text }), { ok: false, stale: true });
  assert.equal(docs.get(String(claimed.outboundId)).state, 'processing', 'stale workers cannot overwrite a newer claim');
  docs.get(String(claimed.outboundId)).leaseUntil = Date.now() - 1;
  assert.equal(await inbox.beginFollowUpDispatch.handler({ db }, { auth, email: args.email, threadId: claimed.threadId, outboundId: claimed.outboundId, claimToken: claimed.claimToken }), 'stale');
  assert.deepEqual(await inbox.prepareGafferFollowUp.handler({ db }, args), { state: 'uncertain' }, 'expired processing lease cannot cause another send');

  const beforeDispatchArgs = { ...args, replyKey: 'abcdef0123456789abcdef04' };
  const beforeDispatch = await inbox.prepareGafferFollowUp.handler({ db }, beforeDispatchArgs);
  docs.get(String(beforeDispatch.outboundId)).leaseUntil = Date.now() - 1;
  assert.equal(await inbox.beginFollowUpDispatch.handler({ db }, { auth, email: args.email, threadId: beforeDispatch.threadId, outboundId: beforeDispatch.outboundId, claimToken: beforeDispatch.claimToken }), 'stale');
  assert.equal(docs.get(String(beforeDispatch.outboundId)).state, 'uncertain', 'expired pre-dispatch claims cannot be reused');

  const phoneArgs = { email: 'phone@example.invalid', name: 'Phone', subject: 'Follow-up', text: 'Your quote.', replyKey: 'abcdef0123456789abcdef02' };
  let phoneSends = 0;
  const phoneContext = {
    runMutation: async (ref, input) => inbox[String(ref).split('.').pop()].handler({ db, scheduler: { runAfter: async () => {} } }, input),
    runAction: async () => { phoneSends++; return { sent: true }; },
  };
  assert.deepEqual(await inbox.sendGafferFollowUp.handler(phoneContext, phoneArgs), { ok: true }, 'trusted telephone path does not require a browser session');
  assert.deepEqual(await inbox.sendGafferFollowUp.handler(phoneContext, phoneArgs), { ok: true, duplicate: true });
  assert.equal(phoneSends, 1);

  const lateArgs = { ...phoneArgs, replyKey: 'abcdef0123456789abcdef03' };
  const lateContext = {
    ...phoneContext,
    runAction: async () => {
      const pending = [...docs.values()].find(row => row.providerId === `out:gaffer-follow-up:${lateArgs.replyKey}`);
      pending.leaseUntil = Date.now() - 1;
      assert.deepEqual(await inbox.prepareGafferFollowUp.handler({ db }, lateArgs), { state: 'uncertain' });
      return { sent: true, messageId: '<accepted@example.invalid>' };
    },
  };
  assert.deepEqual(await inbox.sendGafferFollowUp.handler(lateContext, lateArgs), { ok: false, uncertain: true }, 'provider acceptance after an expired claim remains uncertain for reconciliation');
  const lateOut = [...docs.values()].find(row => row.providerId === `out:gaffer-follow-up:${lateArgs.replyKey}`);
  assert.equal(lateOut.state, 'uncertain');
  assert.deepEqual(await inbox.sendGafferFollowUp.handler(phoneContext, lateArgs), { ok: false, uncertain: true });
  assert.equal(phoneSends, 1, 'ambiguous accepted delivery is not resent');
  console.log('PASS browser follow-up binds account authorization across preparation, dispatch, retry and lease recovery.');
})().catch(error => { console.error(error); process.exitCode = 1; });
