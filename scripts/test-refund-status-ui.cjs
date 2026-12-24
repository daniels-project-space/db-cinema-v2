const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

async function load(entry) {
  const bundle = await esbuild.build({
    entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false,
    jsx: "automatic", external: ["react", "react/jsx-runtime"],
    plugins: [{ name: "ui-fixtures", setup(build) {
      build.onResolve({ filter: /.*/ }, args =>
          args.kind === "entry-point" || ["react", "react/jsx-runtime", "@/lib/renterFacingError", "@/lib/unpaidCancellationReceipt", "@/lib/withActionDeadline", "./returnRefundObservationDisplay"].includes(args.path)
          ? null : ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ loader: "jsx", contents: `
        import React from 'react';
        export default new Proxy(function Link({children}){return <>{children}</>},{get:()=>''});
        export const useSearchParams=()=>({get:()=>null}),useAction=()=>async()=>{};
        export const api={checkout:{}};
        export const formatGbp=value=>'£'+Number(value).toFixed(2),rentalTitle=value=>value;
        export const groupOf=()=> 'past',fmtRange=()=>'',rentalDays=()=>1,countdown=()=>'',rentalReceiptAvailable=()=>false;
        export const isCardHoldSecurityPolicy=()=>false,isSetupIntentSecurityPolicy=()=>false,ASSESSMENT_SECURITY_POLICY_VERSION='2026-11-assessment-v1';
        export const returnEmailDeliveryStatus=()=>null;
        export const laterPickupBlocked=()=>false;
        export const RentalKit=()=>null,VerificationLink=()=>null,BookingReview=()=>null,StatusPill=()=>null,CancelButton=()=>null,BookingProgress=()=>null,PickupHold=()=>null,HoldRenewal=()=>null,RentalAdditionApproval=()=>null,LateFeeApproval=()=>null,AuthenticatedBookingDownload=()=>null;
      ` }));
    }}],
  });
  const mod = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(require, mod, mod.exports);
  return mod.exports;
}

(async () => {
  const { ReturnSettlementReview } = await load("src/components/admin/ReturnSettlementReview.tsx");
  const { BookingTile } = await load("src/components/account/BookingTile.tsx");
  for (const actualReturnedAt of [null, undefined, 0, 9e15]) {
    const data = { draft: false, statement: { actualReturnedAt }, financial: { depositRefund: 0, holdRelease: 0, damageFromHold: 0, damageFromDeposit: 0, lateAssessed: 0, lateWaived: 0 }, email: {} };
    const html = renderToStaticMarkup(React.createElement(ReturnSettlementReview, { data, busy: false, enabled: true, onReview() {} }));
    assert.match(html, /Actual return time:<\/strong> unavailable London time/, `Invalid return time ${actualReturnedAt} should be unavailable`);
  }
  const validReturn = { draft: false, statement: { actualReturnedAt: Date.UTC(2026, 11, 12, 12), returnTimeEstimate: true }, financial: { depositRefund: 0, holdRelease: 0, damageFromHold: 0, damageFromDeposit: 0, lateAssessed: 0, lateWaived: 0 }, email: {} };
  const validReturnHtml = renderToStaticMarkup(React.createElement(ReturnSettlementReview, { data: validReturn, busy: false, enabled: true, onReview() {} }));
  assert.match(validReturnHtml, /Scheduled return time estimate:<\/strong> 12 Dec 2026, 12:00 London time/);
  const observed = { ...validReturn, statement: { depositRefundState: "succeeded" }, financial: { ...validReturn.financial, depositRefund: 50 }, refundObservation: { cash: { state: "failed" }, capturedHold: { state: "unavailable" }, stale: false } };
  const observedHtml = renderToStaticMarkup(React.createElement(ReturnSettlementReview, { data: observed, busy: false, enabled: true, onReview() {} }));
  assert.match(observedHtml, /Cash refund on issued statement/);
  assert.match(observedHtml, /Failed; requires review/);
  assert.match(observedHtml, /Could not confirm; requires review/);
  assert.doesNotMatch(observedHtml, /Cash refund confirmed by Stripe/);
  const staleHtml = renderToStaticMarkup(React.createElement(ReturnSettlementReview, { data: { ...observed, refundObservation: { ...observed.refundObservation, stale: true } }, busy: false, enabled: true, onReview() {} }));
  assert.match(staleHtml, /rental changed during the check/);
  assert.doesNotMatch(staleHtml, /Failed; requires review/);
  const booking = { _id: "fixture", status: "returned", lineItems: [], total: 100, depositAmount: 50, depositRefunded: true, currency: "GBP", fulfilment: "pickup" };
  for (const [state, amount, label] of [["pending", 50, "Cash refund processing"], ["failed", 50, "Cash refund needs attention"], ["awaiting_approval", 50, "Cash refund awaiting approval"], ["succeeded", 50, "Cash refund confirmed by Stripe"], ["succeeded", 0, "No cash refund due"]]) {
    for (const savedCard of [false, true]) {
      const data = { draft: false, securityAlreadySettled: true, statement: { depositRefundState: state }, financial: { depositRefund: amount, holdRelease: 0, damageFromHold: 0, damageFromDeposit: 0, lateAssessed: 0, lateWaived: 0, ...(savedCard ? { savedCardLimit: 100, damageAssessed: 0 } : {}) }, email: {} };
      const html = renderToStaticMarkup(React.createElement(ReturnSettlementReview, { data, busy: false, enabled: true, onReview() {} }));
      assert.ok(html.includes(label), `${state} ${amount} should show ${label}`);
      assert.doesNotMatch(html, /Security has already been settled|Cash deposit refunded/);
    }
    const renter = renderToStaticMarkup(React.createElement(BookingTile, { booking, token: "preview", featured: true }));
    assert.match(renter, /Contact the team for refund status/);
    assert.doesNotMatch(renter, /Refund issued|Refundable security payment £50\.00 ↩/);
  }
  console.log("PASS admin and renter refund status components do not present unconfirmed refunds as completed");
})().catch(error => { console.error(error); process.exitCode = 1; });
