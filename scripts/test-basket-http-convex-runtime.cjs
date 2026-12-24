const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), net = require("node:net"), http = require("node:http");
const { spawn, execFileSync } = require("node:child_process");
const esbuild = require("esbuild");
const root = path.resolve(__dirname, ".."), workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-basket-http-"));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const within = (promise, label) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error(`${label} timed out`)), 45000);
  promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
});
let child, hostProxy;
async function unusedPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer(); server.on("error", reject);
    server.listen(0, "127.0.0.1", () => { const port = server.address().port; server.close(() => resolve(port)); });
  });
}
async function main() {
  for (const name of ["convex", "shared", "src"]) fs.cpSync(path.join(root, name), path.join(workspace, name), { recursive: true });
  for (const name of ["package.json", "tsconfig.json"]) fs.copyFileSync(path.join(root, name), path.join(workspace, name));
  fs.symlinkSync(path.join(root, "node_modules"), path.join(workspace, "node_modules"), "dir");
  fs.rmSync(path.join(workspace, "convex/crons.ts"), { force: true });
  const cache = path.join(os.homedir(), ".cache", "convex", "binaries");
  const version = fs.existsSync(cache) && fs.readdirSync(cache).sort().reverse().find(name => /^precompiled-[\w.-]+$/.test(name) && fs.existsSync(path.join(cache, name, "convex-local-backend")));
  assert(version, "A cached Convex backend is required for the local fixture");
  const guard = path.join(workspace, "offline-guard.cjs");
  fs.writeFileSync(guard, `const original=globalThis.fetch; globalThis.fetch=(input,...args)=>{const u=new URL(input instanceof Request?input.url:String(input));if(u.href==='https://version.convex.dev/v1/local_backend_version')return Promise.resolve(Response.json({version:${JSON.stringify(version)}}));if(u.protocol!=='http:'||u.hostname!=='127.0.0.1')return Promise.reject(Error('External fetch blocked by fixture'));return original(input,...args)};`);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_AGENT_MODE: "anonymous", XDG_CONFIG_HOME: path.join(workspace, "config"), NODE_OPTIONS: `--require=${guard}` };
  const cloudPort = await unusedPort(), sitePort = await unusedPort();
  assert.notEqual(cloudPort, sitePort);
  child = spawn(path.join(root, "node_modules/.bin/convex"), ["dev", "--typecheck", "disable", "--codegen", "disable", "--tail-logs", "disable", "--local-backend-version", version, "--local-cloud-port", String(cloudPort), "--local-site-port", String(sitePort)], { cwd: workspace, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", chunk => output += chunk); child.stderr.on("data", chunk => output += chunk);
  for (let attempt = 0; attempt < 180 && !output.includes("Convex functions ready!") && child.exitCode === null && child.signalCode === null; attempt++) await delay(1000);
  if (!output.includes("[Local]") || !output.includes("Convex functions ready!")) throw Error("Disposable local backend did not become ready");
  const bundle = path.join(workspace, "worker.cjs");
  esbuild.buildSync({ entryPoints: [path.join(root, "cloudflare-production-worker.ts")], outfile: bundle, bundle: true, platform: "node", format: "cjs", logLevel: "silent" });
  const worker = require(bundle).default;
  const workerEnv = { NEXT_PUBLIC_CONVEX_SITE_URL: `http://127.0.0.1:${sitePort}`, ASSETS: { fetch: async () => new Response("missing", { status: 404 }) } };
  const over = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(16384)); controller.enqueue(new Uint8Array(16385)); controller.close(); } });
  const overResponse = await within(worker.fetch(new Request("https://dbcinemarentals.com/api/basket-v2", { method: "POST", body: over, duplex: "half" }), workerEnv), "Oversized fixture");
  assert.equal(overResponse.status, 413, "The real Convex HTTP entry rejects an oversized streamed body");
  const atResponse = await within(worker.fetch(new Request("https://dbcinemarentals.com/api/basket-v2", { method: "POST", body: "x".repeat(32768), duplex: "half" }), workerEnv), "In-limit fixture");
  assert.equal(atResponse.status, 503, "An in-limit body reaches the deliberately unconfigured basket gateway");
  for (const [route, limit, allowedStatus] of [["/api/voice/lead", 16384, 503], ["/api/internal/gaffer-rental-planner", 500000, 401], ["/api/checkout-recovery/guest", 32768, 503]]) {
    const oversized = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(limit)); c.enqueue(new Uint8Array(1)); c.close(); } });
    const rejected = await within(worker.fetch(new Request(`https://dbcinemarentals.com${route}`, { method: "POST", body: oversized, duplex: "half" }), workerEnv), `${route} oversized fixture`);
    assert.equal(rejected.status, 413, `${route} rejects oversized input before the Node bridge`);
    const allowed = await within(worker.fetch(new Request(`https://dbcinemarentals.com${route}`, { method: "POST", body: "x".repeat(limit), duplex: "half" }), workerEnv), `${route} at-limit fixture`);
    assert.equal(allowed.status, allowedStatus, `${route} reaches its deliberately unconfigured handler at the limit`);
  }
  const ingressSecret = "fixture_ingress_secret_0123456789abcdef", gatewaySecret = "fixture_gateway_secret_0123456789abcdef";
  for (const [name, value] of [
    ["GUEST_BASKET_INGRESS_ENABLED", "true"], ["GUEST_BASKET_GATEWAY_SECRET", gatewaySecret],
    ["GUEST_BASKET_SIGNING_SECRET", "fixture_signing_secret_0123456789abcdef"],
    ["GUEST_BASKET_IDENTITY_SECRET", "fixture_identity_secret_0123456789abcdef"],
    ["GUEST_BASKET_TRUSTED_INGRESS", "cloudflare-worker-v1"], ["DBC_CF_RUNTIME", "1"],
    ["DBC_CF_TRUSTED_INGRESS", "cloudflare-worker-v1"], ["DBC_CF_INGRESS_SECRET", ingressSecret],
    ["APP_URL", "https://dbcinemarentals.com"], ["NEXT_PUBLIC_CONVEX_URL", `http://127.0.0.1:${cloudPort}`],
  ]) execFileSync(path.join(root, "node_modules/.bin/convex"), ["env", "set", name, value], { cwd: workspace, env, stdio: "ignore", timeout: 30000 });
  // The local backend runs on 127.0.0.1; emulate Convex's public Host rewrite
  // without contacting a remote service, so the signed public host is used.
  hostProxy = http.createServer((incoming, response) => {
    const upstream = http.request({ hostname: "127.0.0.1", port: sitePort, method: incoming.method, path: incoming.url, headers: { ...incoming.headers, host: "fixture.convex.site" } }, result => {
      response.writeHead(result.statusCode, result.headers); result.pipe(response);
    });
    upstream.on("error", () => { if (!response.headersSent) response.writeHead(502); response.end(); });
    incoming.pipe(upstream);
  });
  await new Promise(resolve => hostProxy.listen(0, "127.0.0.1", resolve));
  const trustedEnv = { ...workerEnv, NEXT_PUBLIC_CONVEX_SITE_URL: `http://127.0.0.1:${hostProxy.address().port}`, DBC_CF_TRUSTED_INGRESS: "cloudflare-worker-v1", DBC_CF_INGRESS_SECRET: ingressSecret };
  const gateway = body => {
    const text = JSON.stringify(body);
    return worker.fetch(new Request("https://dbcinemarentals.com/api/basket-v2", {
      method: "POST", headers: { host: "dbcinemarentals.com", origin: "https://dbcinemarentals.com", "cf-connecting-ip": "192.0.2.1", "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) }, body: text, duplex: "half",
    }), trustedEnv);
  };
  const issueResponse = await within(gateway({ type: "issue" }), "Issue fixture");
  assert.equal(issueResponse.status, 200, "A valid fixture request traverses the actual gateway");
  const issued = await issueResponse.json();
  const executeResponse = await within(gateway({ type: "execute", capability: issued.capability, expectedRevision: issued.revision, requestId: "fixture-basket-write-01", command: { type: "promo", promo: "FIXTURE" } }), "Write fixture");
  assert.equal(executeResponse.status, 200);
  const updated = await executeResponse.json();
  assert.equal(updated.revision, 1);
  assert.equal(updated.snapshot.promo, "FIXTURE");
  const readResponse = await within(gateway({ type: "read", capability: issued.capability }), "Read fixture");
  assert.equal(readResponse.status, 200);
  assert.deepEqual(await readResponse.json(), updated);
  console.log("PASS local Worker → real Convex HTTP → basket gateway: body limit and synthetic issue/write/read");
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  if (hostProxy) { hostProxy.closeAllConnections(); await new Promise(resolve => hostProxy.close(resolve)); }
  if (child?.pid) {
    try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    for (let attempt = 0; attempt < 50 && child.exitCode === null && child.signalCode === null; attempt++) await delay(100);
    if (child.exitCode === null && child.signalCode === null) try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  fs.rmSync(workspace, { recursive: true, force: true });
});
