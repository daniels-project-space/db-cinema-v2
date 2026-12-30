const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "listing-cache-"));
const entry = path.join(out, "worker.cjs");
esbuild.buildSync({
  entryPoints: [path.join(root, "cloudflare-production-worker.ts")],
  outfile: entry,
  bundle: true,
  platform: "node",
  format: "cjs",
});
const worker = require(entry).default;
const store = new Map();
global.caches = {
  default: {
    match: async (request) => store.get(request.url),
    put: async (request, response) => { store.set(request.url, response.clone()); },
  },
};

(async () => {
  let fetches = 0;
  global.fetch = async (url, init) => {
    fetches++;
    assert.equal(String(url), "https://zany-wolf-18.convex.cloud/api/query");
    const body = JSON.parse(init.body);
    assert.equal(body.path, "catalog:getListingBySlug");
    assert.equal(body.args.slug, "sony-fx3");
    return Response.json({ status: "success", value: { slug: "sony-fx3", title: "Sony FX3" } });
  };
  const env = { NEXT_PUBLIC_CONVEX_URL: "https://zany-wolf-18.convex.cloud", ASSETS: { fetch: async () => new Response("missing", { status: 404 }) } };
  const first = await worker.fetch(new Request("https://dbcinemarentals.com/api/public/listing?slug=sony-fx3"), env);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("X-DBC-Listing-Cache"), "miss");
  assert.deepEqual(await first.json(), { slug: "sony-fx3", title: "Sony FX3" });
  const second = await worker.fetch(new Request("https://dbcinemarentals.com/api/public/listing?slug=sony-fx3"), env);
  assert.equal(second.headers.get("X-DBC-Listing-Cache"), "hit");
  assert.equal(fetches, 1, "cached listing JSON does not re-query Convex");
  console.log("PASS worker listing cache");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
