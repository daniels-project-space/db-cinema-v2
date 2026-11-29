const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");

(async () => {
  const root = path.resolve(__dirname, "..");
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: ["src/app/admin/page.tsx", "src/components/admin/RentalOrderTools.tsx", "src/components/gaffer/voiceDisclosure.ts", "src/components/rentals/RentalDeliveryQuoteApproval.tsx", "src/app/checkout/page.tsx"],
    bundle: true,
    platform: "browser",
    format: "esm",
    outdir: "out",
    write: false,
    packages: "external",
    alias: { "@": path.join(root, "src"), "@cvx": path.join(root, "convex") },
  });
  for (const output of result.outputFiles) {
    assert.doesNotMatch(output.text, /The Grand Building|WC2N\s*5EJ|Waterstones bookstore/i, `${output.path} exposes exact pickup details in a public bundle`);
  }
  console.log("PASS pickup privacy: checkout, chat, voice and admin client bundles omit exact pickup details.");
})().catch(error => { console.error(error); process.exitCode = 1; });
