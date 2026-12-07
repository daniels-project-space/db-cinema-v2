const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function fixturePostcodeLookup(workspace, postcodes) {
  const file = path.join(workspace, "convex", "delivery.ts");
  const source = fs.readFileSync(file, "utf8");
  const providerCall = 'await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(pc)}`, { signal: AbortSignal.timeout(POSTCODE_LOOKUP_TIMEOUT_MS) })';
  assert.equal(source.split(providerCall).length, 2, "Fixture must replace only the external geocoder call");
  const lookup = `new Response(JSON.stringify({ result: ${JSON.stringify(postcodes)}.includes(pc)
    ? { latitude: 51.5034, longitude: -0.1276, region: "London" } : null }))`;
  fs.writeFileSync(file, source.replace(providerCall, `(AbortSignal.timeout(POSTCODE_LOOKUP_TIMEOUT_MS), ${lookup})`));
};
