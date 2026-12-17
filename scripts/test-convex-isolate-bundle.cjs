const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const useNodeLine = /^\s*["']use node["'];?\s*$/;

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === "_generated" || name === "node_modules") continue;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts") && name.split(".").length === 2) out.push(full);
  }
  return out;
}

function classify(file) {
  const source = fs.readFileSync(file, "utf8");
  if (!/^\s{0,100}(import|export)/m.test(source)) return null;
  return source.split("\n").some((line) => useNodeLine.test(line)) ? "node" : "isolate";
}

function entries(dir) {
  const isolate = [];
  const node = [];
  for (const file of walk(dir)) {
    const kind = classify(file);
    if (kind === "isolate") isolate.push(file);
    if (kind === "node") node.push(file);
  }
  return { isolate, node };
}

async function bundle(entryPoints, platform) {
  if (!entryPoints.length) return;
  await esbuild.build({
    entryPoints,
    bundle: true,
    platform,
    format: "esm",
    target: "esnext",
    jsx: "automatic",
    write: false,
    splitting: entryPoints.length > 1,
    outdir: entryPoints.length > 1 ? os.tmpdir() : undefined,
    conditions: ["convex", "module"],
    logLevel: "silent",
    absWorkingDir: root,
    define: { "process.env.NODE_ENV": '"production"' },
  });
}

async function expectNodeImportFailure(file) {
  try {
    await bundle([file], "browser");
  } catch (error) {
    const text = (error.errors ?? []).map((item) => item.text).join("\n");
    assert.match(text, /Could not resolve "node:/, text);
    return;
  }
  assert.fail(`${file} imported node:* and the isolate bundle still succeeded`);
}

(async () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "convex-isolate-"));
  fs.writeFileSync(path.join(fixture, "helper.ts"), 'import "node:crypto";\nexport const value = 1;\n');
  fs.writeFileSync(path.join(fixture, "isolate.ts"), 'import { value } from "./helper";\nexport const exposed = value;\n');
  fs.writeFileSync(path.join(fixture, "nodeAction.ts"), '"use node";\nimport "node:crypto";\nexport const action = 1;\n');
  const fixtureEntries = entries(fixture);
  assert.deepEqual(fixtureEntries.isolate.map((file) => path.basename(file)).sort(), ["helper.ts", "isolate.ts"]);
  assert.deepEqual(fixtureEntries.node.map((file) => path.basename(file)), ["nodeAction.ts"]);
  await expectNodeImportFailure(path.join(fixture, "isolate.ts"));
  await bundle(fixtureEntries.node, "node");

  const convexEntries = entries(path.join(root, "convex"));
  assert.ok(convexEntries.isolate.some((file) => file.endsWith(`${path.sep}siteHttp.ts`)));
  assert.ok(convexEntries.node.some((file) => file.endsWith(`${path.sep}siteHttpNode.ts`)));
  assert.ok(!convexEntries.isolate.some((file) => file.endsWith(`${path.sep}siteHttpNode.ts`)));
  await bundle(convexEntries.isolate, "browser");
  await bundle([path.join(root, "convex", "siteHttpNode.ts")], "node");
  console.log(`PASS convex isolate bundle (${convexEntries.isolate.length} isolate, ${convexEntries.node.length} node)`);
})().catch((error) => {
  console.error(error.errors ? error.errors.map((item) => `${item.text} ${item.location?.file ?? ""}`).join("\n") : error);
  process.exit(1);
});
