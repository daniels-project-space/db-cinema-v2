const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const worker = fs.readFileSync(path.join(root, "cloudflare-production-worker.ts"), "utf8");
const shells = [...worker.matchAll(/shell:\s*"([^"]+)"/g)].map((match) => match[1]);
const assets = path.resolve(root, process.env.CF_ASSETS_DIR || "cloudflare-assets");

assert.deepEqual(shells, [
  "/cf-shell/gear",
  "/cf-shell/kit",
  "/cf-shell/cart-quote",
  "/cf-shell/offer",
  "/cf-shell/admin",
  "/cf-shell/account",
  "/cf-shell/verify",
]);
assert.ok(!worker.includes('"/_shell/'), "The worker must not fetch the private Next.js shell folder");
assert.ok(fs.existsSync(assets), `Missing harvested assets at ${assets}`);

for (const shell of shells) {
  const relative = shell.slice(1);
  const candidates = [path.join(assets, `${relative}.html`), path.join(assets, relative, "index.html")];
  const file = candidates.find((candidate) => fs.existsSync(candidate));
  assert.ok(file, `Missing built HTML for ${shell}. Checked ${candidates.join(", ")}`);
  const html = fs.readFileSync(file, "utf8");
  assert.ok(html.trim().length > 0, `${shell} HTML is empty`);
  assert.match(html, /noindex/i, `${shell} must be noindex`);
  assert.match(html, /nofollow/i, `${shell} must be nofollow`);
}

const robots = fs.readFileSync(path.join(assets, "robots.txt"), "utf8");
assert.match(robots, /Disallow:\s*\/cf-shell\//);
console.log(`PASS cloudflare shell assets (${shells.length})`);
