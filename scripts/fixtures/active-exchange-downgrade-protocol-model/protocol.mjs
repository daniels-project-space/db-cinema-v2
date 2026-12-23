import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// Local protocol candidate. The caller must supply server-owned, immutable
// snapshots and a serializable Manager transaction. There is no HTTP handler
// or default provider configuration in this module.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
const encode = value => JSON.stringify(canonical(value));
const digest = value => createHash("sha256").update(encode(value)).digest("hex");
function requireThat(condition, message = "Settlement needs review") {
  if (!condition) throw new Error(message);
}
const text = value => typeof value === "string" && value.length > 0 && value.length <= 2048;
const positive = value => Number.isSafeInteger(value) && value > 0;
const mac = (payload, secret) => createHmac("sha256", secret)
  .update("dbc-active-exchange-refund-proof-v1\0").update(encode(payload)).digest("hex");
function checkSecret(secret) {
  requireThat(typeof secret === "string" && Buffer.byteLength(secret) >= 32, "Proof key unavailable");
}
function checkContext(context) {
  requireThat(context && ["requestId", "fingerprint", "bookingId", "executionKey",
    "decisionReceipt", "handoverReceipt", "quoteFingerprint", "consentDigest",
    "fundingDigest", "merchantAccountId"].every(key => text(context[key])));
  requireThat(positive(context.bookingRevision) && positive(context.stockRevision)
    && positive(context.refundPence) && context.currency === "gbp"
    && typeof context.livemode === "boolean" && text(context.requestId)
    && context.executionKey === `active-exchange-downgrade-${context.requestId.slice(9)}-0`);
  requireThat(Array.isArray(context.sources) && context.sources.length > 0 && context.sources.length <= 20);
  const payments = new Set(), refunds = new Set();
  let total = 0;
  for (const source of context.sources) {
    requireThat(source && typeof source.paymentIntentId === "string" && /^pi_[A-Za-z0-9]+$/.test(source.paymentIntentId)
      && typeof source.refundId === "string" && /^re_[A-Za-z0-9]+$/.test(source.refundId)
      && positive(source.amountPence) && !payments.has(source.paymentIntentId) && !refunds.has(source.refundId));
    payments.add(source.paymentIntentId); refunds.add(source.refundId); total += source.amountPence;
  }
  requireThat(Number.isSafeInteger(total) && total === context.refundPence);
}

// Run only in the independently protected website/provider-verifying service.
// stripe must be scoped to the configured merchant account. An untrusted
// request must never supply context, merchant configuration, or the secret.
export async function verifyAndSignRefundProof({ context, stripe, secret, now = Date.now() }) {
  checkSecret(secret); checkContext(context);
  requireThat(positive(now));
  const account = await stripe.retrieveAccount();
  requireThat(account?.id === context.merchantAccountId);
  for (const source of context.sources) {
    const [refund, intent] = await Promise.all([
      stripe.retrieveRefund(source.refundId),
      stripe.retrievePaymentIntent(source.paymentIntentId),
    ]);
    const intentId = typeof refund?.payment_intent === "string" ? refund.payment_intent : refund?.payment_intent?.id;
    const chargeId = typeof refund?.charge === "string" ? refund.charge : refund?.charge?.id;
    const latestCharge = typeof intent?.latest_charge === "string" ? intent.latest_charge : intent?.latest_charge?.id;
    requireThat(refund?.id === source.refundId && refund.status === "succeeded"
      && refund.amount === source.amountPence && refund.currency === context.currency
      && intentId === source.paymentIntentId && intent?.id === source.paymentIntentId
      && intent.status === "succeeded" && intent.currency === context.currency
      && intent.livemode === context.livemode && refund.livemode === context.livemode
      && typeof chargeId === "string" && chargeId === latestCharge);
    const charge = await stripe.retrieveCharge(chargeId);
    const chargeIntent = typeof charge?.payment_intent === "string" ? charge.payment_intent : charge?.payment_intent?.id;
    requireThat(charge?.id === chargeId && chargeIntent === source.paymentIntentId
      && charge.currency === context.currency && charge.livemode === context.livemode
      && charge.disputed === false && Number.isSafeInteger(charge.amount_refunded)
      && charge.amount_refunded >= source.amountPence);
  }
  const payload = { version: 1, kind: "active_exchange_refund_proof", contextDigest: digest(context),
    issuedAt: now, expiresAt: now + 60_000 };
  return { payload, signature: mac(payload, secret) };
}

export function verifyRefundProof({ context, proof, secret, now = Date.now() }) {
  checkSecret(secret); checkContext(context);
  const p = proof?.payload;
  requireThat(p && p.version === 1 && p.kind === "active_exchange_refund_proof"
    && p.contextDigest === digest(context) && positive(p.issuedAt) && positive(p.expiresAt)
    && p.expiresAt === p.issuedAt + 60_000 && p.issuedAt <= now && now < p.expiresAt
    && typeof proof.signature === "string" && /^[a-f0-9]{64}$/.test(proof.signature));
  const expected = Buffer.from(mac(p, secret), "hex"), received = Buffer.from(proof.signature, "hex");
  requireThat(timingSafeEqual(expected, received));
}

// The adapter's transaction MUST serialize all stock writers and atomically
// read the server-owned frozen context, check the exact claim/stock revision,
// recheck capacity and write both conversion and its durable receipt. Its
// commitConversion method must perform the stock mutation inside that same
// transaction. Receipt lookup is for exact replays only.
export async function convertWithRefundProof({ store, requestId, proof, secret, conversionSecret, now = Date.now() }) {
  checkSecret(conversionSecret);
  requireThat(conversionSecret !== secret, "Separate proof keys required");
  return store.transaction(async tx => {
    const context = await tx.readFrozenContext(requestId);
    requireThat(context?.requestId === requestId);
    verifyRefundProof({ context, proof, secret, now });
    const previous = await tx.readConversion(requestId);
    if (previous) {
      requireThat(previous.contextDigest === digest(context) && previous.kind === "active_exchange_refund_conversion");
      return { receipt: previous, signature: mac(previous, conversionSecret), replayed: true };
    }
    const authority = await tx.readStockAuthority(context);
    requireThat(authority?.revision === context.stockRevision && authority.claimCurrent === true
      && authority.handoverCurrent === true && authority.decisionCurrent === true
      && authority.capacityAvailable === true && authority.conflict === false);
    const receipt = { version: 1, kind: "active_exchange_refund_conversion",
      requestId, contextDigest: digest(context), stockRevision: context.stockRevision,
      convertedAt: now };
    await tx.commitConversion(context, receipt);
    return { receipt, signature: mac(receipt, conversionSecret), replayed: false };
  });
}

// Run in a website transaction. readCurrentSettlement must verify the paid
// refund receipts, ownership, consent, frozen quote, current booking revision,
// local claim and handover. applySettlement must atomically update inventory,
// booking, payment ledger, adjustment document and a notification outbox.
// The outbox delivers after commit and uses the operation ID as its dedupe key.
export async function settleWebsite({ store, requestId, conversion, conversionSecret }) {
  checkSecret(conversionSecret);
  return store.transaction(async tx => {
    const context = await tx.readFrozenContext(requestId);
    checkContext(context);
    const receipt = conversion?.receipt;
    requireThat(context.requestId === requestId && receipt?.version === 1
      && receipt.kind === "active_exchange_refund_conversion"
      && receipt.requestId === requestId && receipt.contextDigest === digest(context)
      && receipt.stockRevision === context.stockRevision && positive(receipt.convertedAt)
      && typeof conversion.signature === "string" && /^[a-f0-9]{64}$/.test(conversion.signature));
    requireThat(timingSafeEqual(Buffer.from(mac(receipt, conversionSecret), "hex"),
      Buffer.from(conversion.signature, "hex")));
    const previous = await tx.readSettlement(requestId);
    if (previous) {
      requireThat(previous.contextDigest === digest(context) && previous.conversionSignature === conversion.signature);
      return { settled: true, replayed: true };
    }
    const current = await tx.readCurrentSettlement(context);
    requireThat(current?.refundsSucceeded === true && current.bookingCurrent === true
      && current.claimCurrent === true && current.consentCurrent === true
      && current.handoverCurrent === true && current.ledgerCurrent === true);
    await tx.applySettlement(context, { contextDigest: digest(context), conversionSignature: conversion.signature });
    return { settled: true, replayed: false };
  });
}
