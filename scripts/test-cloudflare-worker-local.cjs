/* Real local workerd + isolated HTTP fixture. Never points at a customer backend. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const crypto = require("node:crypto");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

const root = path.resolve(__dirname, "..");
const events = [];
let catalogRevision = `synthetic-cache-${crypto.randomBytes(12).toString("hex")}-a`;
let catalogTitle = "Synthetic cache camera Alpha";
const fixture = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://127.0.0.1").pathname;
  if (!["/api/mutation", "/api/query"].includes(pathname)) {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      events.push({ path: pathname, method: req.method, bytes: Buffer.concat(chunks).length });
      res.writeHead(202, { "content-type": "text/plain", "x-fixture": "convex-site" });
      res.end(`proxied ${req.method} ${pathname}`);
    });
    return;
  }
  if (req.method !== "POST") { res.writeHead(404); return res.end(); }
  let body = "";
  req.on("data", chunk => { body += chunk; });
  req.on("end", () => {
    try {
      const input = JSON.parse(body);
      events.push({ path: req.url, function: input.path });
      res.writeHead(200, { "content-type": "application/json" });
      const listing = { _id: "listing-synthetic", slug: "synthetic-cache-camera", title: catalogTitle, category: "Camera", bookable: true, marketingOnly: true, displayOnly: true, description: "Synthetic listing", heroImage: null, gallery: [], imageSources: [], pricing: { daily: 80 }, depositAmount: 0, active: true, minimumRentalDays: 1 };
      let value = input.path === "rateLimit:hit" ? { allowed: true, retryAfterMs: 0 } : null;
      if (input.path === "catalog:publicRevision") value = catalogRevision;
      const queryArgs = Array.isArray(input.args) ? input.args[0] : input.args;
      if (input.path === "catalog:getListingBySlug") value = queryArgs?.slug === listing.slug ? listing : null;
      if (input.path === "catalog:discovery") value = { page: [{ slug: listing.slug, title: catalogTitle, category: "Camera", image: null, lastModified: 1800000000000 }], isDone: true, continueCursor: "" };
      if (input.path === "catalog:discoveryCameraPage") value = { page: [{ slug: listing.slug, title: catalogTitle, category: "Camera", image: null }], isDone: true, continueCursor: "" };
      if (input.path === "catalog:cinemaSpotlight" || input.path === "catalog:bestSellers" || input.path === "catalog:categories" || input.path === "catalog:discoveryOffers" || input.path === "reviews:listVerifiedHyggloHighlights") value = [];
      res.end(JSON.stringify({ status: "success", value }));
    } catch { res.writeHead(400); res.end(); }
  });
});

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(Error(`${command} exited ${code}`)));
  });
}
function localRequest(origin, pathname, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const request = https.request(origin + pathname, { method: data ? "POST" : "GET", rejectUnauthorized: false, headers: {
      origin, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}),
      "cf-connecting-ip": "203.0.113.20", "x-dbc-cloudflare-ingress": "forged", ...extraHeaders,
    } }, response => {
      const chunks = [];
      response.on("data", chunk => { chunks.push(chunk); });
      response.on("end", () => { const bytes = Buffer.concat(chunks); resolve({ status: response.statusCode, contentType: response.headers["content-type"], location: response.headers.location, cookies: response.headers["set-cookie"], bytes, raw: bytes.toString("utf8") }); });
    });
    request.setTimeout(30000, () => request.destroy(Error("local Worker request timed out")));
    request.once("error", reject);
    request.end(data);
  });
}
async function unusedPort() {
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  return port;
}

(async () => {
  for (const file of [".env", ".env.local", ".env.production", ".env.production.local", ".dev.vars", ".dev.vars.production"]) {
    assert(!fs.existsSync(path.join(root, file)), `${file} must be absent for this isolated fixture`);
  }
  await new Promise((resolve, reject) => fixture.once("error", reject).listen(0, "127.0.0.1", resolve));
  const convex = `http://127.0.0.1:${fixture.address().port}`;
  const workerPort = await unusedPort();
  const origin = `https://127.0.0.1:${workerPort}`;
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_PUBLIC_CONVEX_URL: convex, NEXT_PUBLIC_SITE_LIVE: "false", NEXT_TELEMETRY_DISABLED: "1", WRANGLER_SEND_METRICS: "false" };
  let worker;
  let output = "";
  try {
    await run("npm", ["run", "build:cloudflare"], env);
    const args = ["dev", "--config", "wrangler.production.jsonc", "--local", "--ip", "127.0.0.1", "--port", String(workerPort), "--inspector-port", String(await unusedPort()), "--local-protocol", "https", "--show-interactive-dev-session=false", "--log-level", "warn", "--persist-to", path.join(root, ".tmp-worker-state")];
    const vars = {
      DBC_CF_TRUSTED_INGRESS: "cloudflare-worker-v1", DBC_CF_INGRESS_SECRET: "fixture-cloudflare-secret-00000000000000000000",
      CONVEX_SITE_URL: convex, NEXT_PUBLIC_CONVEX_SITE_URL: convex, NEXT_PUBLIC_CONVEX_URL: convex, APP_URL: origin,
    };
    for (const [key, value] of Object.entries(vars)) args.push("--var", `${key}:${value}`);
    worker = spawn(path.join(root, "node_modules/.bin/wrangler"), args, { cwd: root, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [worker.stdout, worker.stderr]) stream.on("data", chunk => { output = (output + chunk).slice(-20000); });
    let robots;
    const deadline = Date.now() + 300_000;
    while (Date.now() < deadline) {
      if (worker.exitCode !== null) throw Error(`Local Worker exited: ${output.slice(-3000)}`);
      try { robots = await localRequest(origin, "/robots.txt"); break; } catch { await delay(500); }
    }
    assert(robots, `Local Worker did not start: ${output.slice(-3000)}`);
    assert.equal(robots.status, 200);
    assert.match(robots.raw, /Disallow: \/(?:\s|$)/);
    assert.match(robots.raw, /Disallow:\s*\/cf-shell\//);
    const gear = await localRequest(origin, "/gear");
    assert.equal(gear.status, 200, output.slice(-2000));
    assert.match(gear.raw, /Synthetic cache camera Alpha/);
    const detail = await localRequest(origin, "/gear/synthetic-cache-camera");
    assert.equal(detail.status, 200, "Static gear export includes the fixture listing");
    assert.match(detail.raw, /Synthetic cache camera Alpha/);
    for (const pathname of ["/admin", "/verify/return", "/kit/example-kit", "/account/access", "/cart/quote/example-quote"]) {
      const shell = await localRequest(origin, pathname);
      assert.equal(shell.status, 200, `${pathname} shell: ${shell.raw.slice(0, 200)}`);
      assert.match(shell.raw, /<html/i);
      assert.ok(shell.raw.trim().length > 0, pathname);
    }
    const proxied = await localRequest(origin, "/api/email/inbound", { type: "email.delivered" });
    assert.equal(proxied.status, 202, output.slice(-2000));
    assert.match(proxied.raw, /proxied POST \/api\/email\/inbound/);
    assert.ok(events.some((event) => event.path === "/api/email/inbound" && event.method === "POST" && event.bytes > 0));
    console.log("PASS local Cloudflare Worker: static gear export, cf-shell HTML, robots, and Convex proxy.");
  } finally {
    if (worker?.pid && worker.exitCode === null) {
      try { process.kill(-worker.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
      await Promise.race([new Promise(resolve => worker.once("exit", resolve)), delay(3000)]);
    }
    await new Promise(resolve => fixture.close(resolve));
    fs.rmSync(path.join(root, ".tmp-worker-state"), { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
