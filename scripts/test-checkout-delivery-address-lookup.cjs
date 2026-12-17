const assert = require("node:assert/strict");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

const limiterCalls = [];
let allowed = true;
let bundledShard;
const bundledReads = [];
setMock("node:fs/promises", { readFile: async (file, encoding) => {
  bundledReads.push({ file, encoding });
  if (bundledShard === undefined) throw Object.assign(new Error("No mapped premises"), { code: "ENOENT" });
  return bundledShard;
} });
setMock("@/lib/ratelimit", { rateLimit: async (...args) => {
  limiterCalls.push(args.slice(1));
  return { allowed, retryAfterSec: 60 };
} });
const { GET } = load("src/app/api/checkout-delivery-addresses/route.ts");

async function checkAddressLookup() {
  const originalFetch = global.fetch;
  const savedKey = process.env.DBC_OS_PLACES_API_KEY;
  const savedAddressConnectKey = process.env.DBC_ADDRESSCONNECT_API_KEY;
  const providerCalls = [];
  let upstream;
  global.fetch = async (url, options) => {
    providerCalls.push({ url, options });
    const result = typeof upstream === "function" ? upstream(url) : upstream;
    if (result instanceof Error) throw result;
    return result;
  };
  const lookup = (postcode) => GET(new Request(`https://checkout.fixture.invalid/api/checkout-delivery-addresses?postcode=${encodeURIComponent(postcode)}`));
  try {
    delete process.env.DBC_OS_PLACES_API_KEY;
    delete process.env.DBC_ADDRESSCONNECT_API_KEY;
    const openAddress = "Flat 4, 12 Open Fixture Road, London, SW1A 1AA";
    bundledShard = JSON.stringify({ SW1A1AA: [openAddress, openAddress, "Wrong Street, EC1A 1BB", "SW1A 1AA", 12], SW1A2AA: ["Different rental address, SW1A 2AA"] });
    const openResponse = await lookup("sw1a1aa");
    assert.equal(openResponse.status, 200);
    assert.deepEqual(await openResponse.json(), { addresses: [openAddress], provider: "openstreetmap" });
    assert.match(bundledReads.at(-1).file, /\/public\/data\/checkout-addresses\/sw1a\.json$/);
    assert.equal(bundledReads.at(-1).encoding, "utf8");
    assert.equal(providerCalls.length, 0, "Open postcode suggestions must not make any external requests");
    assert.deepEqual(await (await lookup("SW1A 3AA")).json(), { addresses: [] });
    bundledShard = undefined;
    assert.deepEqual(await (await lookup("SW1A 1AA")).json(), { addresses: [] });
    limiterCalls.length = 0;
    process.env.DBC_OS_PLACES_API_KEY = "fixture-provider-key";
    process.env.DBC_ADDRESSCONNECT_API_KEY = "fixture-addressconnect-key";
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
    assert.equal(options.headers.get("key"), "fixture-provider-key");
    assert.equal(options.headers.has("X-API-Key"), false);
    assert.equal(options.redirect, "error");
    assert.equal(providerCalls.length, 1, "Successful primary lookup consumes no secondary quota");

    upstream = new Response(null, { status: 404 });
    assert.deepEqual(await (await lookup("SW1A 1AA")).json(), { addresses: [] });
    upstream = Response.json({ header: { totalresults: 0 } });
    const empty = await lookup("SW1A 1AA");
    assert.equal(empty.status, 200);
    assert.deepEqual(await empty.json(), { addresses: [] });
    assert.equal(providerCalls.length, 3, "Authoritative empty results consume no secondary quota");
    delete process.env.DBC_ADDRESSCONNECT_API_KEY;
    for (const result of [Response.json({}), Response.json({header:{totalresults:2}}), Response.json({results:null,header:{totalresults:0}}), new Response("not JSON"), new Response("x".repeat(513 * 1024)), new Response(null, { status: 403 }), new DOMException("Timeout", "TimeoutError")]) {
      upstream = result;
      const failed = await lookup("SW1A 1AA");
      assert.equal(failed.status, 503);
      assert.deepEqual(await failed.json(), { addresses: [] });
    }

    delete process.env.DBC_OS_PLACES_API_KEY;
    process.env.DBC_ADDRESSCONNECT_API_KEY = "fixture-addressconnect-key";
    const premise = { postcode: "SW1A 1AA", label: address, sub_building_name: "FLAT 2", uprn: 12345 };
    const namedPremise = { postcode: "sw1a1aa", label: "Fixture House, London, SW1A 1AA", building_name: "Fixture House" };
    const results = [
      premise,
      premise,
      namedPremise,
      { ...premise, postcode: "EC1A 1BB" },
      { ...premise, label: "Flat 1, Other Street, EC1A 1BB" },
      { ...premise, label: "SW1A 1AA" },
      { ...premise, label: "Flat 1,\nLondon, SW1A 1AA" },
      { ...premise, label: "Flat 1, London, SW1A 1AA, EC1A 1BB" },
      { postcode: "SW1A 1AA", label: "Fixture Street, London, SW1A 1AA", thoroughfare: "Fixture Street" },
      { ...premise, label: null },
      ...Array(90).fill(null),
      { postcode: "SW1A 1AA", label: "3 Fixture Street, London, SW1A 1AA", building_number: "3" },
    ];
    upstream = Response.json({ postcode: "SW1A1AA", results, count: results.length, total: results.length });
    const callsBeforeSuccess = providerCalls.length;
    const addressConnectResponse = await lookup("sw1a 1aa");
    assert.equal(addressConnectResponse.headers.get("Cache-Control"), "private, no-store");
    assert.equal(addressConnectResponse.status, 200);
    assert.deepEqual(await addressConnectResponse.json(), { addresses: [address, namedPremise.label], provider: "addressconnect" });
    assert.equal(providerCalls.length, callsBeforeSuccess + 1);
    const request = providerCalls.at(-1);
    assert.equal(request.url.origin, "https://api.addressconnect.co.uk");
    assert.equal(request.url.pathname, "/v1/postcode/SW1A1AA");
    assert.deepEqual(Object.fromEntries(request.url.searchParams), { limit: "100" });
    assert.equal(request.options.headers.get("X-API-Key"), "fixture-addressconnect-key");
    assert.equal(request.options.headers.has("key"), false);
    assert.equal(request.options.cache, "no-store");
    assert.equal(request.options.redirect, "error");
    assert.ok(request.options.signal instanceof AbortSignal);

    allowed = false;
    assert.equal((await lookup("SW1A 1AA")).status, 429);
    assert.equal(providerCalls.length, callsBeforeSuccess + 1);
    allowed = true;
    upstream = Response.json({ postcode: "SW1A1AA", results: [], count: 0, total: 0 });
    assert.deepEqual(await (await lookup("SW1A 1AA")).json(), { addresses: [], provider: "addressconnect" });
    for (const result of [
      new Response(null, { status: 402 }),
      new Response(null, { status: 429 }),
      new Response(null, { status: 403 }),
      new Response("x".repeat(513 * 1024)),
      Response.json({ postcode: "EC1A1BB", results: [premise], count: 1, total: 1 }),
      Response.json({ postcode: "SW1A1AA" }),
    ]) {
      upstream = result;
      const callsBeforeFailure = providerCalls.length;
      const failed = await lookup("SW1A 1AA");
      assert.equal(failed.status, 503);
      assert.deepEqual(await failed.json(), { addresses: [] });
      assert.equal(providerCalls.length, callsBeforeFailure + 1);
    }
    bundledShard = JSON.stringify({ SW1A1AA: [openAddress] });
    upstream = new Response(null, { status: 429 });
    const fallback = await lookup("SW1A 1AA");
    assert.equal(fallback.status, 200);
    assert.deepEqual(await fallback.json(), { addresses: [openAddress], provider: "openstreetmap" });

    process.env.DBC_OS_PLACES_API_KEY = "fixture-provider-key";
    bundledShard = undefined;
    const beforeFailover = providerCalls.length;
    upstream = url => url.hostname === "api.os.uk"
      ? new Response(null, { status: 429 })
      : Response.json({ postcode: "SW1A1AA", results: [namedPremise] });
    assert.deepEqual(await (await lookup("SW1A 1AA")).json(), {
      addresses: [namedPremise.label], provider: "addressconnect",
    });
    assert.deepEqual(providerCalls.slice(beforeFailover).map(call => call.url.hostname), ["api.os.uk", "api.addressconnect.co.uk"]);
    assert.equal(providerCalls.at(-1).options.headers.has("key"), false);
    upstream = url => url.hostname === "api.os.uk"
      ? new DOMException("Timeout", "TimeoutError")
      : Response.json({ postcode: "SW1A1AA", results: [] });
    const emptyFailover = await lookup("SW1A 1AA");
    assert.equal(emptyFailover.status, 200);
    assert.deepEqual(await emptyFailover.json(), { addresses: [], provider: "addressconnect" });
    upstream = () => new Response(null, { status: 503 });
    assert.equal((await lookup("SW1A 1AA")).status, 503);
    bundledShard = JSON.stringify({ SW1A1AA: [openAddress] });
    assert.deepEqual(await (await lookup("SW1A 1AA")).json(), { addresses: [openAddress], provider: "openstreetmap" });
    console.log("PASS checkout address lookup: open and licensed exact premises, bounds, quota fallback and manual fallback.");
  } finally {
    global.fetch = originalFetch;
    if (savedKey === undefined) delete process.env.DBC_OS_PLACES_API_KEY;
    else process.env.DBC_OS_PLACES_API_KEY = savedKey;
    if (savedAddressConnectKey === undefined) delete process.env.DBC_ADDRESSCONNECT_API_KEY;
    else process.env.DBC_ADDRESSCONNECT_API_KEY = savedAddressConnectKey;
  }
}

checkAddressLookup().catch((error) => { console.error(error); process.exitCode = 1; });
