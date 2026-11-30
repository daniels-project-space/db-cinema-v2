const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

(async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, "../src/components/admin/DepositSettlementControl.tsx")],
    bundle: true,
    platform: "node",
    format: "cjs",
    write: false,
    jsx: "automatic",
    external: ["react", "react/jsx-runtime"],
    plugins: [{
      name: "fixture-pricing",
      setup(build) {
        build.onResolve({ filter: /^@\/lib\/pricing$/ }, () => ({ path: "pricing", namespace: "fixture" }));
        build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "export const formatGbp = value => `£${Number(value).toFixed(2)}`;", loader: "js" }));
      },
    }],
  });
  const componentModule = { exports: {} };
  new Function("require", "module", "exports", result.outputFiles[0].text)(require, componentModule, componentModule.exports);
  const html = renderToStaticMarkup(React.createElement(componentModule.exports.DepositSettlementControl, { paid: 100, kept: 50, onChange() {} }));
  assert.match(html, /Decide how much deposit to return/);
  assert.match(html, /Amount to keep/);
  assert.match(html, /Refund amount/);
  assert.doesNotMatch(html, /Amount refunded|Amount kept/, "Choosing an amount must not imply the deposit has already been settled");
  assert.match(html, /Selecting an amount does not send money/);
  assert.match(html, /type="button"[^>]*aria-pressed="true"[^>]*>Keep half \(£50\.00\)/);
  assert.match(html, /Refund the full deposit/);
  assert.match(html, /Keep all \(£100\.00\)/);
  const originalUseId = React.useId;
  try {
    React.useId = () => "deposit-test";
    for (const [paidPence, expectedKeptPence] of [[0, 0], [1, 1], [2, 1], [4999, 2500], [5000, 2500], [9999, 5000]]) {
      let submitted;
      const tree = componentModule.exports.DepositSettlementControl({ paid: paidPence / 100, kept: 0, onChange(value) { submitted = value; } });
      const buttons = React.Children.toArray(tree.props.children).flatMap(child => child?.props?.children ? React.Children.toArray(child.props.children) : []).filter(child => child?.type === "button");
      const half = buttons.find(button => button.props["data-testid"] === "deposit-choose-half");
      assert.ok(half, "half-deposit control is present");
      half.props.onClick();
      assert.equal(submitted, expectedKeptPence / 100, `exact retained amount for ${paidPence}p deposit`);
      const keptPence = Math.round(submitted * 100);
      const refundedPence = paidPence - keptPence;
      assert.ok(keptPence <= paidPence, "retained amount never exceeds the deposit");
      assert.equal(keptPence + refundedPence, paidPence, "retained and refunded pence conserve the deposit");
    }
  } finally {
    React.useId = originalUseId;
  }
  console.log("Deposit controls select exact penny amounts and conserve odd and even deposits.");
})().catch(error => { console.error(error); process.exitCode = 1; });
