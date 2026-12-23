import test from "node:test";
import assert from "node:assert/strict";
import { verifyAndSignRefundProof, verifyRefundProof, convertWithRefundProof, settleWebsite } from "./protocol.mjs";

const now = 1_800_000_000_000;
const secret = "local-test-secret-only-".repeat(3);
const conversionSecret = "distinct-conversion-secret-".repeat(3);
const context = () => ({
  requestId: "exchange_abcdef123456", fingerprint: "frozen-fingerprint",
  bookingId: "booking1", bookingRevision: 7, stockRevision: 19,
  executionKey: "active-exchange-downgrade-abcdef123456-0",
  decisionReceipt: "decision", handoverReceipt: "handover", quoteFingerprint: "quote",
  consentDigest: "consent-digest", fundingDigest: "funding-digest",
  merchantAccountId: "acct_test", currency: "gbp", livemode: false, refundPence: 1500,
  sources: [
    { paymentIntentId: "pi_one", refundId: "re_one", amountPence: 1000 },
    { paymentIntentId: "pi_two", refundId: "re_two", amountPence: 500 },
  ],
});
function provider(overrides = {}) {
  const sources = context().sources;
  return {
    retrieveAccount: async () => ({ id: "acct_test" }),
    retrieveRefund: async id => {
      const row = sources.find(s => s.refundId === id);
      return { id, status: "succeeded", amount: row.amountPence, currency: "gbp",
        livemode: false, payment_intent: row.paymentIntentId, charge: "ch_" + id, ...overrides.refund };
    },
    retrievePaymentIntent: async id => ({
      id, status: "succeeded", currency: "gbp", livemode: false,
      latest_charge: "ch_" + sources.find(s => s.paymentIntentId === id).refundId, ...overrides.intent,
    }),
    retrieveCharge: async id => ({
      id, payment_intent: sources.find(s => "ch_" + s.refundId === id).paymentIntentId,
      currency: "gbp", livemode: false, disputed: false, amount_refunded: 1000, ...overrides.charge,
    }),
  };
}
const sign = (ctx = context(), stripe = provider()) => verifyAndSignRefundProof({ context: ctx, stripe, secret, now });
test("independently checks every refund, payment, charge, merchant, amount and mode", async () => {
  const proof = await sign();
  verifyRefundProof({ context: context(), proof, secret, now });
  for (const changes of [
    { refund: { status: "pending" } }, { refund: { amount: 1 } },
    { refund: { payment_intent: "pi_other" } }, { refund: { livemode: true } },
    { intent: { latest_charge: "ch_other" } }, { charge: { disputed: true } },
    { charge: { amount_refunded: 0 } },
  ]) await assert.rejects(sign(context(), provider(changes)));
  await assert.rejects(sign({ ...context(), merchantAccountId: "acct_other" }));
  await assert.rejects(sign({ ...context(), sources: [...context().sources, context().sources[0]] }));
});
test("rejects altered, expired or cross-context proofs", async () => {
  const proof = await sign();
  assert.throws(() => verifyRefundProof({ context: { ...context(), stockRevision: 20 }, proof, secret, now }));
  assert.throws(() => verifyRefundProof({ context: context(), proof, secret, now: now + 60_000 }));
  assert.throws(() => verifyRefundProof({ context: context(), proof: { ...proof, signature: "0".repeat(64) }, secret, now }));
});
test("conversion requires current serialized stock authority, replays once and fails closed on drift", async () => {
  const ctx = context(), proof = await sign();
  let receipt, commits = 0;
  let authority = { revision: 19, claimCurrent: true, handoverCurrent: true, decisionCurrent: true, capacityAvailable: true, conflict: false };
  const store = { transaction: async callback => callback({
    readFrozenContext: async () => ctx,
    readConversion: async () => receipt,
    readStockAuthority: async () => authority,
    commitConversion: async (_, next) => { commits++; receipt = next; },
  }) };
  const convert = () => convertWithRefundProof({ store, requestId: ctx.requestId, proof, secret, conversionSecret, now });
  for (const patch of [{ revision: 20 }, { conflict: true }, { capacityAvailable: false }, { handoverCurrent: false }]) {
    const original = authority;
    authority = { ...original, ...patch };
    await assert.rejects(convert()); authority = original;
  }
  assert.equal((await convert()).replayed, false);
  assert.equal((await convert()).replayed, true);
  assert.equal(commits, 1);
  ctx.quoteFingerprint = "changed";
  await assert.rejects(convert());
});
test("website settlement requires signed conversion and current local evidence, with idempotent outbox", async () => {
  const ctx = context(), proof = await sign();
  let receipt, settlement, commits = 0;
  const authority = { revision: 19, claimCurrent: true, handoverCurrent: true, decisionCurrent: true, capacityAvailable: true, conflict: false };
  const manager = { transaction: async callback => callback({
    readFrozenContext: async () => ctx, readConversion: async () => receipt,
    readStockAuthority: async () => authority, commitConversion: async (_, next) => { receipt = next; },
  }) };
  const conversion = await convertWithRefundProof({ store: manager, requestId: ctx.requestId, proof, secret, conversionSecret, now });
  const current = { refundsSucceeded: true, bookingCurrent: true, claimCurrent: true, consentCurrent: true, handoverCurrent: true, ledgerCurrent: true };
  const website = { transaction: async callback => callback({
    readFrozenContext: async () => ctx, readSettlement: async () => settlement,
    readCurrentSettlement: async () => current, applySettlement: async (_, next) => { commits++; settlement = next; },
  }) };
  const settle = (c = conversion) => settleWebsite({ store: website, requestId: ctx.requestId, conversion: c, conversionSecret });
  for (const key of Object.keys(current)) {
    current[key] = false; await assert.rejects(settle()); current[key] = true;
  }
  await assert.rejects(settle({ ...conversion, signature: "0".repeat(64) }));
  assert.equal((await settle()).replayed, false);
  assert.equal((await settle()).replayed, true);
  assert.equal(commits, 1);
});
