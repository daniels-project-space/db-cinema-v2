/* Exercise the build guard against a disposable generated bundle. */
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-pdf-adapter-"));
const scripts = path.join(fixture, "scripts");
const yoga = path.join(fixture, "node_modules/yoga-layout");
const generated = path.join(fixture, ".open-next/server-functions/default");
const renderer = '"node_modules/@react-pdf/renderer/lib/react-pdf.js"';
const loader = 'async function yogaLoader(){return wrap(await load())}var init=__esm({"node_modules/yoga-layout/dist/src/load.js"(){}});';
const original = renderer + ";" + loader;

function run() { return spawnSync(process.execPath, [path.join(scripts, "prepare-cloudflare-pdf.cjs")], { cwd: fixture, encoding: "utf8" }); }
function reset(handler) {
  fs.rmSync(generated, { recursive: true, force: true });
  fs.mkdirSync(generated, { recursive: true });
  fs.writeFileSync(path.join(generated, "handler.mjs"), handler);
}
try {
  fs.mkdirSync(scripts, { recursive: true });
  fs.mkdirSync(path.join(yoga, "dist/binaries"), { recursive: true });
  fs.copyFileSync(path.join(root, "scripts/prepare-cloudflare-pdf.cjs"), path.join(scripts, "prepare-cloudflare-pdf.cjs"));
  fs.writeFileSync(path.join(yoga, "package.json"), JSON.stringify({ version: "3.2.1" }));
  const yogaSource = fs.readFileSync(path.join(root, "node_modules/yoga-layout/dist/binaries/yoga-wasm-base64-esm.js"));
  fs.writeFileSync(path.join(yoga, "dist/binaries/yoga-wasm-base64-esm.js"), yogaSource);

  reset(original);
  assert.equal(run().status, 0, "The expected generated loader must be patched");
  const patched = fs.readFileSync(path.join(generated, "handler.mjs"), "utf8");
  assert.match(patched, /new WebAssembly\.Instance\(__dbcPdfYogaModule,imports\)/);
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(generated, "dbc-pdf-yoga.wasm"))).digest("hex"), "7ba9c9483c8c38a468e9aef4a95ed72fad8a43594be8e5123eb3bdb6479edf5b");
  assert.notEqual(run().status, 0, "A second patch must not silently alter an already patched build");

  for (const bad of [renderer + ";" + loader + loader, loader, renderer + ";async function changed(){}", original + '"node_modules/@react-pdf/renderer/lib/react-pdf.browser.js"']) {
    reset(bad);
    assert.notEqual(run().status, 0, "Unexpected or ambiguous generated code must fail closed");
    assert.equal(fs.readFileSync(path.join(generated, "handler.mjs"), "utf8"), bad);
    assert.equal(fs.existsSync(path.join(generated, "dbc-pdf-yoga.wasm")), false);
  }
  fs.writeFileSync(path.join(yoga, "dist/binaries/yoga-wasm-base64-esm.js"), "data:application/octet-stream;base64,AAAA");
  reset(original);
  assert.notEqual(run().status, 0, "An unrecognized Yoga binary must fail closed");
  assert.equal(fs.readFileSync(path.join(generated, "handler.mjs"), "utf8"), original);
  console.log("PASS Cloudflare PDF adapter: exact loader and binary, duplicate or changed code rejection, and no partial patch.");
} finally { fs.rmSync(fixture, { recursive: true, force: true }); }
