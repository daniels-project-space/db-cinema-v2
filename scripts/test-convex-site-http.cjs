const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(root, ".tmp-site-http-"));

function stubPlugin() {
  return {
    name: "stub-convex",
    setup(build) {
      build.onResolve({ filter: /\/_generated\/(server|api)$/ }, (args) => ({ path: args.path, namespace: "stub" }));
      build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents: `
          exports.httpAction = (handler) => handler;
          exports.internalAction = (config) => config;
          exports.internal = { siteHttpNode: { handleSiteRequest: "internal.siteHttpNode.handleSiteRequest" } };
        `,
        loader: "js",
      }));
    },
  };
}

(async () => {
await esbuild.build({
  entryPoints: [path.join(root, "convex/siteHttpCodec.ts")],
  outfile: path.join(out, "codec.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
});
await esbuild.build({
  entryPoints: [path.join(root, "convex/siteHttp.ts")],
  outfile: path.join(out, "siteHttp.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  plugins: [stubPlugin()],
});
await esbuild.build({
  entryPoints: [path.join(root, "convex/siteHttpNode.ts")],
  outfile: path.join(out, "siteHttpNode.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  packages: "external",
  alias: { "@": path.join(root, "src"), "@cvx": path.join(root, "convex") },
  plugins: [stubPlugin()],
});

const codec = require(path.join(out, "codec.cjs"));
const siteHttp = require(path.join(out, "siteHttp.cjs"));
const siteHttpNode = require(path.join(out, "siteHttpNode.cjs"));
const source = fs.readFileSync(path.join(root, "convex/siteHttp.ts"), "utf8");
assert.doesNotMatch(source, /siteDispatch|node:crypto|node:net/);
assert.match(fs.readFileSync(path.join(root, "convex/siteHttpNode.ts"), "utf8"), /^"use node";/);

  const encoded = new Headers();
  encoded.append("content-type", "text/calendar");
  encoded.append("set-cookie", "ics=one; Path=/");
  encoded.append("set-cookie", "ics=two; Path=/; Secure");
  const ics = Uint8Array.from([0x42, 0x45, 0x47, 0x49, 0x4e, 0x00, 0xff]);
  const packed = { status: 200, headers: codec.headerPairs(encoded), bodyBase64: codec.bytesToBase64(ics) };
  const restored = new Response(codec.responseBody(packed.status, codec.base64ToBytes(packed.bodyBase64)), { status: packed.status, headers: codec.headersFromPairs(packed.headers) });
  assert.deepEqual(restored.headers.getSetCookie(), ["ics=one; Path=/", "ics=two; Path=/; Secure"]);
  assert.equal(Buffer.compare(Buffer.from(await restored.arrayBuffer()), Buffer.from(ics)), 0);

  const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x01]);
  const requestHeaders = new Headers();
  requestHeaders.append("content-type", "application/json");
  requestHeaders.append("x-trace", "one");
  requestHeaders.append("x-trace", "two");
  requestHeaders.append("set-cookie", "request=a");
  requestHeaders.append("set-cookie", "request=b");
  let forwarded;
  const response = await siteHttp.siteRequest({
    runAction: async (ref, args) => {
      forwarded = { ref, args };
      return siteHttpNode.handleSiteRequest.handler(null, args);
    },
  }, new Request("https://example.convex.site/api/swml/inbound?x=1", {
    method: "POST",
    headers: requestHeaders,
    body: pdf,
  }));

  assert.equal(forwarded.ref, "internal.siteHttpNode.handleSiteRequest");
  assert.equal(forwarded.args.method, "POST");
  assert.equal(forwarded.args.url, "https://example.convex.site/api/swml/inbound?x=1");
  assert.deepEqual(Buffer.from(forwarded.args.bodyBase64, "base64"), Buffer.from(pdf));
  const forwardedHeaders = new Headers();
  for (const [key, value] of forwarded.args.headers) forwardedHeaders.append(key, value);
  assert.equal(forwardedHeaders.get("content-type"), "application/json");
  assert.equal(forwardedHeaders.get("x-trace"), "one, two");
  assert.deepEqual(forwardedHeaders.getSetCookie(), ["request=a", "request=b"]);
  assert.equal(response.status, 200);
  const swml = await response.json();
  assert.equal(swml.version, "1.0.0");

  const binary = Uint8Array.from([0, 255, 1, 2, 3, 254]);
  const originalDispatch = siteHttpNode.handleSiteRequest.handler;
  siteHttpNode.handleSiteRequest.handler = async (_ctx, args) => {
    const headers = new Headers();
    for (const pair of args.headers) headers.append(pair[0], pair[1]);
    assert.equal(Buffer.compare(Buffer.from(args.bodyBase64, "base64"), Buffer.from(binary)), 0);
    const body = new Response(binary, {
      status: 200,
      headers: [
        ["content-type", "application/pdf"],
        ["set-cookie", "session=one; Path=/"],
        ["set-cookie", "session=two; Path=/; HttpOnly"],
        ["x-repeat", "left"],
        ["cache-control", "no-store"],
      ],
    });
    const bytes = Buffer.from(await body.arrayBuffer());
    return {
      status: body.status,
      headers: [...body.headers.entries()].filter(([key]) => key !== "set-cookie").concat(body.headers.getSetCookie().map((cookie) => ["set-cookie", cookie])),
      bodyBase64: bytes.toString("base64"),
    };
  };
  try {
    const roundTrip = await siteHttp.siteRequest({
      runAction: async (_ref, args) => siteHttpNode.handleSiteRequest.handler(null, args),
    }, new Request("https://example.convex.site/api/invoice/fixture", {
      method: "POST",
      headers: { "content-type": "application/pdf" },
      body: binary,
    }));
    assert.equal(roundTrip.status, 200);
    assert.equal(roundTrip.headers.get("content-type"), "application/pdf");
    assert.equal(roundTrip.headers.get("cache-control"), "no-store");
    assert.deepEqual(roundTrip.headers.getSetCookie(), ["session=one; Path=/", "session=two; Path=/; HttpOnly"]);
    assert.equal(Buffer.compare(Buffer.from(await roundTrip.arrayBuffer()), Buffer.from(binary)), 0);
  } finally {
    siteHttpNode.handleSiteRequest.handler = originalDispatch;
  }

  const empty = await siteHttp.siteRequest({
    runAction: async () => ({ status: 204, headers: [["cache-control", "no-store"]], bodyBase64: "" }),
  }, new Request("https://example.convex.site/api/empty"));
  assert.equal(empty.status, 204);
  assert.equal(await empty.text(), "");
  for (const [route, limit] of [["/api/voice/lead", 16384], ["/api/internal/gaffer-rental-planner", 500000], ["/api/checkout-recovery/guest", 32768]]) {
    let forwardedCount = 0;
    let forwardedBody;
    const ctx = { runAction: async (_ref, args) => { forwardedCount++; forwardedBody = Buffer.from(args.bodyBase64, "base64"); return { status: 204, headers: [], bodyBase64: "" }; } };
    const allowed = await siteHttp.siteRequest(ctx, new Request(`https://example.convex.site${route}`, { method: "POST", body: "x".repeat(limit) }));
    assert.equal(allowed.status, 204, `${route} permits its documented body limit`);
    assert.equal(forwardedBody.length, limit);
    const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(limit)); c.enqueue(new Uint8Array(1)); c.close(); } });
    const oversized = await siteHttp.siteRequest(ctx, new Request(`https://example.convex.site${route}/`, { method: "POST", body: stream, duplex: "half" }));
    assert.equal(oversized.status, 413, `${route} bounds chunked input before the Node bridge`);
    assert.equal(oversized.headers.get("cache-control"), "no-store");
    assert.equal(forwardedCount, 1, `${route} does not forward oversized input`);
    const declared = await siteHttp.siteRequest(ctx, new Request(`https://example.convex.site${route}`, { method: "POST", headers: { "content-length": String(limit + 1) }, body: "x" }));
    assert.equal(declared.status, 413, `${route} rejects oversized declared input`);
    assert.equal(forwardedCount, 1);
  }
  let basketForwarded = 0;
  let basketBytes;
  const basketContext = { runAction: async (_ref, args) => { basketForwarded++; basketBytes = Buffer.from(args.bodyBase64, "base64"); return { status: 204, headers: [], bodyBase64: "" }; } };
  const exact = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(16384).fill(65)); controller.enqueue(new Uint8Array(16384).fill(66)); controller.close(); } });
  const atLimit = await siteHttp.siteRequest(basketContext, new Request("https://example.convex.site/api/basket-v2", { method: "POST", body: exact, duplex: "half" }));
  assert.equal(atLimit.status, 204);
  assert.deepEqual(basketBytes, Buffer.concat([Buffer.alloc(16384, 65), Buffer.alloc(16384, 66)]), "Allowed chunks reach the Node bridge without corruption");
  const overLimit = await siteHttp.siteRequest(basketContext, new Request("https://example.convex.site/api/basket-v2/", { method: "POST", body: "x".repeat(32769) }));
  assert.equal(overLimit.status, 413, "Basket input must be bounded before the site gateway forwards its body");
  assert.equal(overLimit.headers.get("cache-control"), "no-store");
  assert.equal(basketForwarded, 1);
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(16384)); controller.enqueue(new Uint8Array(16385)); controller.close(); } });
  const chunked = await siteHttp.siteRequest(basketContext, new Request("https://example.convex.site/api/basket-v2", { method: "POST", body: stream, duplex: "half" }));
  assert.equal(chunked.status, 413, "The same bound applies without a declared length");
  assert.equal(basketForwarded, 1);
  const declared = await siteHttp.siteRequest(basketContext, new Request("https://example.convex.site/api/basket-v2", { method: "POST", headers: { "content-length": "32769" }, body: "x" }));
  assert.equal(declared.status, 413, "An oversized declared body is rejected before bridge dispatch");
  assert.equal(basketForwarded, 1);
  console.log("PASS convex site http round trip");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  fs.rmSync(out, { recursive: true, force: true });
});
