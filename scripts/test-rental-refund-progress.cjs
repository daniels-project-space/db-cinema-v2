const assert = require("node:assert/strict");
const esbuild = require("esbuild");

const compiled = esbuild.buildSync({ entryPoints: ["src/lib/rentalRefundProgress.ts"], bundle: true, platform: "node", format: "cjs", write: false });
const moduleFixture = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(require, moduleFixture, moduleFixture.exports);
const { rentalRefundProgress } = moduleFixture.exports;

assert.match(rentalRefundProgress({ status: "prepared" }), /not confirmed it was sent/);
assert.match(rentalRefundProgress({ status: "pending" }), /completion is not confirmed/);
assert.match(rentalRefundProgress({ status: "pending", refundReceipts: [{ status: "awaiting_approval" }] }), /requires approval in Stripe/);
assert.match(rentalRefundProgress({ status: "prepared", refundReceipts: [{ status: "succeeded" }, { status: "awaiting_approval" }] }), /requires approval in Stripe/);
assert.match(rentalRefundProgress({ status: "succeeded" }), /confirmed by Stripe/);
assert.match(rentalRefundProgress({ status: "failed" }), /Check the existing attempt/);
assert.match(rentalRefundProgress({ status: "failed", refundReceipts: [{ status: "awaiting_approval" }] }), /requires approval in Stripe/);
assert.match(rentalRefundProgress({ status: "succeeded", refundReceipts: [{ status: "awaiting_approval" }] }), /confirmed by Stripe/);
assert.match(rentalRefundProgress({ status: "succeeded", refundStatusConflict: true }), /conflicting results/);
console.log("PASS refund progress clearly distinguishes saved, unconfirmed and approval-required attempts");
