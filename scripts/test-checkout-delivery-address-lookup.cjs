const assert = require("node:assert/strict");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

const limiterCalls = [];
let allowed = true;
setMock("@/lib/ratelimit", { rateLimit: async (...args) => {
  limiterCalls.push(args.slice(1));
  return { allowed, retryAfterSec: 60 };
} });
const { GET } = load("src/app/api/checkout-delivery-addresses/route.ts");

async function checkAddressLookup() {
  const originalFetch = global.fetch;
  const savedKey = process.env.DBC_OS_PLACES_API_KEY;
  const providerCalls = [];
  let upstream;
  global.fetch = async (url, options) => {
    providerCalls.push({ url, options });
    if (upstream instanceof Error) throw upstream;
    return upstream;
  };
  const lookup = (postcode) => GET(new Request(`https://checkout.fixture.invalid/api/checkout-delivery-addresses?postcode=${encodeURIComponent(postcode)}`));
  try {
    delete process.env.DBC_OS_PLACES_API_KEY;
    assert.equal((await lookup("SW1A 1AA")).status, 503);
    process.env.DBC_OS_PLACES_API_KEY = "fixture-provider-key";
    assert.equal((await lookup("SW1A")).status, 400);
    assert.equal((await lookup("SW1A              1AA")).status, 400);
    assert.equal(limiterCalls.length, 0);

    allowed = false;
    const limited = await lookup("SW1A 1AA");
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("Retry-After"), "60");
    assert.equal(providerCalls.length, 0);
    assert.deepEqual(limiterCalls.at(-1), ["delivery-addresses", 5, 60000, { failOpen: false }]);

    allowed = true;
    const address = "FLAT 2, 1 FIXTURE STREET, LONDON, SW1A 1AA";
    const entry = { DPA: { ADDRESS: address, POSTCODE: "SW1A 1AA", UPRN: 12345, X_COORDINATE: 10 } };
    upstream = Response.json({ results: [
      entry,
      entry,
      { DPA: { ADDRESS: address, POSTCODE: "EC1A 1BB" } },
      { DPA: { ADDRESS: "FLAT 1, ANOTHER STREET, EC1A 1BB", POSTCODE: "SW1A 1AA" } },
      { DPA: { ADDRESS: "SW1A       1AA", POSTCODE: "SW1A 1AA" } },
      { LPI: { ADDRESS: address, POSTCODE: "SW1A 1AA" } },
      null,
      ...Array(93).fill({ DPA: { ADDRESS: `${"x".repeat(500)}, SW1A 1AA`, POSTCODE: "SW1A 1AA" } }),
      { DPA: { ADDRESS: "3 FIXTURE STREET, SW1A 1AA", POSTCODE: "SW1A 1AA" } },
    ] });
    const successful = await lookup("sw1a1aa");
    assert.equal(successful.status, 200);
    assert.equal(successful.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(await successful.json(), { addresses: [address] });
    const { url, options } = providerCalls.at(-1);
    assert.equal(url.origin, "https://api.os.uk");
    assert.equal(url.pathname, "/search/places/v1/postcode");
    assert.deepEqual(Object.fromEntries(url.searchParams), { postcode: "SW1A 1AA", dataset: "DPA", maxresults: "100" });
    assert.equal(options.headers.key, "fixture-provider-key");
    assert.equal(options.redirect, "error");

    upstream = new Response(null, { status: 404 });
    assert.deepEqual(await (await lookup("SW1A 1AA")).json(), { addresses: [] });
    for (const result of [new Response("not JSON"), new Response("x".repeat(513 * 1024)), new Response(null, { status: 403 }), new DOMException("Timeout", "TimeoutError")]) {
      upstream = result;
      const failed = await lookup("SW1A 1AA");
      assert.equal(failed.status, 503);
      assert.deepEqual(await failed.json(), { addresses: [] });
    }
    console.log("PASS exact-postcode address lookup: opt-in, rate limits, exact DPA matches, bounds and manual fallbacks.");
  } finally {
    global.fetch = originalFetch;
    if (savedKey === undefined) delete process.env.DBC_OS_PLACES_API_KEY;
    else process.env.DBC_OS_PLACES_API_KEY = savedKey;
  }
}

checkAddressLookup().catch((error) => { console.error(error); process.exitCode = 1; });
