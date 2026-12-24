const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHmac } = require("node:crypto");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(root, ".tmp-convex-routes-"));
esbuild.buildSync({
  entryPoints: [path.join(root, "src/server/siteDispatch.ts")],
  outfile: path.join(out, "dispatch.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  packages: "external",
  jsx: "automatic",
  alias: { "@": path.join(root, "src"), "@cvx": path.join(root, "convex") },
});
const httpSource = fs.readFileSync(path.join(root, "convex/http.ts"), "utf8");
assert.match(httpSource, /pathPrefix:\s*"\/api\/"/);
const dispatch = require(path.join(out, "dispatch.cjs"));
for (const route of dispatch.SITE_ROUTES) {
  assert.match(httpSource, /\/api\//);
  assert.ok(route.path.startsWith("/api/"), route.path);
}

(async () => {
  const swml = await dispatch.dispatchSiteRequest(new Request("https://example.convex.site/api/swml/inbound"));
  assert.equal(swml.status, 200);
  const payload = await swml.json();
  assert.equal(payload.version, "1.0.0");

  const raw = JSON.stringify({ type: "email.delivered", data: {} });
  const secret = `whsec_${Buffer.from("convex-http-route-test-secret").toString("base64")}`;
  const id = "msg_contract";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${id}.${timestamp}.${raw}`).digest("base64");
  process.env.RESEND_WEBHOOK_SECRET = secret;
  process.env.INBOUND_EMAIL_SECRET = "inbound-secret";
  process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.convex.cloud";
  const email = await dispatch.dispatchSiteRequest(new Request("https://example.convex.site/api/email/inbound", {
    method: "POST",
    headers: { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}`, "content-type": "application/json" },
    body: raw,
  }));
  assert.equal(email.status, 400, "A valid signature must reach payload validation with the original bytes");
  assert.match(await email.text(), /missing delivery event identity/);

  const voice = await dispatch.dispatchSiteRequest(new Request("https://example.convex.site/api/voice", { method: "POST", body: "{}" }));
  assert.equal(voice.status, 503);
  for (const method of ["GET", "POST", "PATCH"]) {
    const request = new Request("https://example.convex.site/api/marketing/promos?projectId=fixture", {
      method, ...(method === "GET" ? {} : { body: "{}" }),
    });
    const response = await dispatch.dispatchSiteRequest(request);
    assert.equal(response.status, 401, `${method} must reach the promotion auth boundary`);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  console.log(`PASS convex site routes (${dispatch.SITE_ROUTES.length})`);
  fs.rmSync(out, { recursive: true, force: true });
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
