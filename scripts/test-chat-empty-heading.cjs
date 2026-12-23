const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

if (process.argv[2] !== "child") {
  const result = spawnSync(process.execPath, [__filename, "child"], { encoding: "utf8", timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  console.log("Chat empty-heading rendering passed");
} else {
  const fs = require("node:fs");
  const path = require("node:path");
  const ts = require("typescript");
  const source = fs.readFileSync(path.join(__dirname, "../src/components/chat/FormattedChatMessage.tsx"), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const moduleObject = { exports: {} };
  const jsx = (type, props) => ({ type, props });
  const load = name => name === "react/jsx-runtime" ? { jsx, jsxs: jsx }
    : name === "@/components/EmailLink" ? { EmailLink() {} }
    : name === "@/lib/chatLinks" ? { approvedStripeCheckoutUrl: () => false, isChatVerificationUrl: () => false }
    : name.endsWith("/shared/chatMessageDiagnostics") ? { isInternalRouteDiagnosticLine: () => false }
    : require(name);
  new Function("require", "module", "exports", compiled)(load, moduleObject, moduleObject.exports);
  const render = moduleObject.exports.FormattedChatMessage;
  const textOf = node => Array.isArray(node) ? node.map(textOf).join("") : node && typeof node === "object" ? textOf(node.props?.children) : typeof node === "boolean" ? "" : String(node ?? "");
  for (const tone of ["rental", "gaffer"]) {
    for (const text of ["# ", "## ", "### ", "Before\n# \nAfter"]) {
      assert.equal(textOf(render({ text, tone })), text.replace(/\n/g, ""), `${tone}: incomplete headings remain readable`);
    }
    const heading = render({ text: "Before\n## Details\nAfter", tone });
    assert.equal(heading.props.children[1].type, "h4", `${tone}: valid headings retain their structure`);
  }
}
