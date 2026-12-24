const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), net = require("node:net");
const { spawn, execFileSync } = require("node:child_process");
const esbuild = require("esbuild");
const root = path.resolve(__dirname, ".."), workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-promo-runtime-"));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let child;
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
  assert(version, "A cached Convex backend is required for the network-isolated fixture");
  const guard = path.join(workspace, "offline-guard.cjs");
  fs.writeFileSync(guard, `const original=globalThis.fetch; globalThis.fetch=(input,...args)=>{const u=new URL(input instanceof Request?input.url:String(input));if(u.href==='https://version.convex.dev/v1/local_backend_version')return Promise.resolve(Response.json({version:${JSON.stringify(version)}}));if(u.protocol!=='http:'||u.hostname!=='127.0.0.1')return Promise.reject(Error('External fetch blocked by fixture'));return original(input,...args)};`);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_AGENT_MODE: "anonymous", XDG_CONFIG_HOME: path.join(workspace, "config"), NODE_OPTIONS: `--require=${guard}` };
  const cloudPort = await unusedPort(), sitePort = await unusedPort();
  assert.notEqual(cloudPort, sitePort);
  const cli = path.join(root, "node_modules/.bin/convex");
  child = spawn(cli, ["dev", "--typecheck", "disable", "--codegen", "disable", "--tail-logs", "disable", "--local-backend-version", version, "--local-cloud-port", String(cloudPort), "--local-site-port", String(sitePort)], { cwd: workspace, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", chunk => output += chunk); child.stderr.on("data", chunk => output += chunk);
  for (let attempt = 0; attempt < 180 && !output.includes("Convex functions ready!") && child.exitCode === null && child.signalCode === null; attempt++) await delay(1000);
  if (!output.includes("[Local]") || !output.includes("Convex functions ready!")) throw Error(`Isolated backend did not start: ${output.slice(-1200)}`);
  const token = "fixture_marketing_token_0123456789abcdef", projectId = "fixture-project";
  for (const [name, value] of [["MEDIA_ENGINE_PROMO_TOKEN", token], ["MEDIA_ENGINE_PROMO_PROJECT_ID", projectId], ["NEXT_PUBLIC_CONVEX_URL", `http://127.0.0.1:${cloudPort}`]]) {
    execFileSync(cli, ["env", "set", name, value], { cwd: workspace, env, stdio: "ignore", timeout: 30000 });
  }
  const entry = path.join(workspace, "worker.cjs");
  esbuild.buildSync({ entryPoints: [path.join(root, "cloudflare-production-worker.ts")], outfile: entry, bundle: true, platform: "node", format: "cjs" });
  const worker = require(entry).default;
  const workerEnv = { NEXT_PUBLIC_CONVEX_SITE_URL: `http://127.0.0.1:${sitePort}`, ASSETS: { fetch: async () => new Response("missing", { status: 404 }) } };
  const call = (method, body, supplied = token) => worker.fetch(new Request(`https://dbcinemarentals.com/api/marketing/promos?projectId=${projectId}`, {
    method, headers: { authorization: `Bearer ${supplied}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
  }), workerEnv);
  assert.equal((await call("GET", null, "incorrect_fixture_token_0123456789abcdef")).status, 401);
  const offer = { projectId, campaignId: "fixture", campaignName: "Fixture campaign", code: "fixture20", type: "percent", value: 20, tags: [], offerSlug: "fixture-campaign" };
  const created = await call("POST", offer);
  assert.equal(created.status, 201);
  assert.equal((await created.json()).offer.active, false);
  const listed = await call("GET", null);
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).length, 1);
  const wrongProject = await call("POST", { ...offer, projectId: "different-project", code: "fixture21" });
  assert.equal(wrongProject.status, 401);
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(4096)); controller.enqueue(new Uint8Array(4097)); controller.close(); } });
  const oversized = await worker.fetch(new Request("https://dbcinemarentals.com/api/marketing/promos", {
    method: "POST", headers: { authorization: `Bearer ${token}` }, body: stream, duplex: "half",
  }), workerEnv);
  assert.equal(oversized.status, 413);
  assert.equal((await (await call("GET", null)).json()).length, 1);
  console.log("PASS synthetic authenticated Cloudflare Worker → Convex HTTP → dispatcher → real Convex promo boundary; no external provider used.");
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (child?.pid) {
    try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    for (let attempt = 0; attempt < 50 && child.exitCode === null && child.signalCode === null; attempt++) await delay(100);
    if (child.exitCode === null && child.signalCode === null) try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  fs.rmSync(workspace, { recursive: true, force: true });
});
