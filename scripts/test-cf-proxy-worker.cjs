const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "cf-worker-"));
const entry = path.join(out, "worker.cjs");
esbuild.buildSync({
  entryPoints: [path.join(root, "cloudflare-production-worker.ts")],
  outfile: entry,
  bundle: true,
  platform: "node",
  format: "cjs",
});
const bundled = require(entry);
const worker = bundled.default;
let shellRequest;
const env = { NEXT_PUBLIC_CONVEX_SITE_URL: "https://example.convex.site", ASSETS: { fetch: async (request) => {
  const pathname = new URL(request.url).pathname;
  if (pathname.startsWith("/cf-shell/")) {
    shellRequest = request;
    return new Response("<html>shell</html>", { status: 200 });
  }
  return new Response("missing", { status: 404 });
} } };

(async () => {
  const body = Buffer.from("signed-webhook-bytes");
  let forwarded;
  global.fetch = async (url, init) => {
    forwarded = { url: String(url), init };
    const streamed = init.body ? Buffer.from(await new Response(init.body).arrayBuffer()) : Buffer.alloc(0);
    forwarded.bytes = streamed;
    return new Response("proxied", { status: 202, headers: { "x-upstream": "1" } });
  };
  const response = await worker.fetch(new Request("https://preview.workers.dev/api/email/inbound?x=1", {
    method: "POST",
    headers: { "content-type": "application/json", "x-dbc-cloudflare-ingress": "spoofed", "x-dbc-public-host": "spoofed.example", "svix-signature": "v1,abc" },
    body,
    duplex: "half",
  }), env);
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("X-DBC-Hosting"), "cloudflare-proxy");
  assert.equal(forwarded.url, "https://example.convex.site/api/email/inbound?x=1");
  assert.equal(forwarded.init.method, "POST");
  assert.equal(forwarded.init.redirect, "manual");
  assert.equal(forwarded.init.headers.get("x-dbc-cloudflare-ingress"), null);
  assert.equal(forwarded.init.headers.get("x-dbc-public-host"), null);
  assert.equal(forwarded.init.headers.get("svix-signature"), "v1,abc");
  assert.equal(Buffer.compare(forwarded.bytes, body), 0);

  const shell = await worker.fetch(new Request("https://dbcinemarentals.com/gear/not-built-yet"), env);
  assert.equal(shell.headers.get("X-DBC-Hosting"), "cloudflare-static");
  assert.equal(await shell.text(), "<html>shell</html>");
  assert.equal(new URL(shellRequest.url).pathname, "/cf-shell/gear");
  const offer = await worker.fetch(new Request("https://dbcinemarentals.com/offer/fixture-campaign"), env);
  assert.equal(offer.headers.get("X-DBC-Hosting"), "cloudflare-static");
  assert.equal(new URL(shellRequest.url).pathname, "/cf-shell/offer");
  const offerPost = await worker.fetch(new Request("https://dbcinemarentals.com/offer/fixture-campaign", { method: "POST", body: "fixture", duplex: "half" }), env);
  assert.equal(offerPost.headers.get("X-DBC-Hosting"), "cloudflare-proxy");
  assert.equal(bundled.DOQueueHandler, undefined);

  global.fetch = async () => ({ status: 101, headers: new Headers(), body: null });
  const switching = await worker.fetch(new Request("https://dbcinemarentals.com/api/socket"), env);
  assert.equal(switching.status, 101);
  assert.equal(switching.headers.get("X-DBC-Hosting"), null);
  console.log("PASS cloudflare proxy worker");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
