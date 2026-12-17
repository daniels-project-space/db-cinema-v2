const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const build = path.resolve(process.argv[2] || ".next");
const roots = [path.join(build, "static"), path.join(build, "server", "app"), path.resolve(process.argv[3] || "public")];
let checked = 0;
const addressShard = JSON.parse(fs.readFileSync(path.join(roots[2], "data/checkout-addresses/wc2n.json"), "utf8"));
assert.equal(addressShard.WC2N5EJ, undefined, "The private handover postcode is not exposed by public address suggestions");
const addressBuilder = fs.readFileSync(path.resolve("scripts/build-london-checkout-addresses.py"), "utf8");
assert.match(addressBuilder, /PRIVATE_PICKUP_POSTCODES\s*=\s*\{\s*"WC2N5EJ"\s*\}/, "Regenerating public suggestions keeps the private handover postcode excluded");
function scan(directory) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const name = path.join(directory, entry.name);
    if (entry.isDirectory()) scan(name);
    else if (entry.isFile() && (directory.startsWith(roots[1]) ? /\.(?:html|rsc|txt|meta)$/.test(entry.name) : /\.(?:js|css|json|html|rsc|txt|svg|xml|webmanifest|map)$/.test(entry.name))) {
      checked++;
      assert(!/the grand building|wc2n(?:\s|%20|\+)*5ej|waterstones(?:\s|%20|\+)+bookstore/i.test(fs.readFileSync(name, "utf8")), `Exact pickup details found in public build asset: ${name}`);
    }
  }
}
for (const root of roots) scan(root);
assert(checked > 0 && fs.existsSync(roots[0]), "No client build assets found to inspect.");
console.log(`PASS pickup privacy: scanned ${checked} public build assets.`);
