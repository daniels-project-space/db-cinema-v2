const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { ConvexHttpClient } = require("convex/browser"), { makeFunctionReference } = require("convex/server");
const root = path.resolve(__dirname, ".."), workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-campaign-reservation-"));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let child;

async function main() {
  for (const name of ["convex", "shared", "src"]) fs.cpSync(path.join(root, name), path.join(workspace, name), { recursive: true });
  for (const name of ["package.json", "tsconfig.json"]) fs.copyFileSync(path.join(root, name), path.join(workspace, name));
  fs.symlinkSync(path.join(root, "node_modules"), path.join(workspace, "node_modules"), "dir");
  fs.rmSync(path.join(workspace, "convex/crons.ts"), { force: true });
  fs.copyFileSync(path.join(__dirname, "fixtures/marketing-promo-reservation-runtime.ts.fixture"), path.join(workspace, "convex/marketing_reservation_qualify.ts"));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_AGENT_MODE: "anonymous", XDG_CONFIG_HOME: path.join(workspace, "config") };
  const cache = path.join(os.homedir(), ".cache", "convex", "binaries");
  const version = fs.existsSync(cache) && fs.readdirSync(cache).sort().reverse().find(name => /^precompiled-[\w.-]+$/.test(name) && fs.existsSync(path.join(cache, name, "convex-local-backend")));
  assert(version, "A cached Convex backend is required for the network-isolated fixture");
  const guard = path.join(workspace, "offline-guard.cjs");
  fs.writeFileSync(guard, `const original=globalThis.fetch; globalThis.fetch=(input,...args)=>{const u=new URL(input instanceof Request?input.url:String(input));if(u.href==='https://version.convex.dev/v1/local_backend_version')return Promise.resolve(Response.json({version:${JSON.stringify(version)}}));if(u.protocol!=='http:'||u.hostname!=='127.0.0.1')return Promise.reject(Error('External fetch blocked by fixture'));return original(input,...args)};`);
  env.NODE_OPTIONS = `--require=${guard}`;
  child = spawn(path.join(root, "node_modules/.bin/convex"), ["dev", "--typecheck", "disable", "--codegen", "disable", "--tail-logs", "disable", "--local-backend-version", version], { cwd: workspace, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", chunk => output += chunk); child.stderr.on("data", chunk => output += chunk);
  for (let attempt = 0; attempt < 180 && !output.includes("Convex functions ready!") && child.exitCode === null && child.signalCode === null; attempt++) await delay(1000);
  const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
  if (!match || !output.includes("[Local]") || !output.includes("Convex functions ready!")) throw Error(`Isolated backend did not start: ${output.slice(-1200)}`);
  const token = "fixture_campaign_token_0123456789abcdef", projectId = "fixture-project";
  for (const [name, value] of [["MEDIA_ENGINE_PROMO_TOKEN", token], ["MEDIA_ENGINE_PROMO_PROJECT_ID", projectId]])
    execFileSync(path.join(root, "node_modules/.bin/convex"), ["env", "set", name, value], { cwd: workspace, env, stdio: "ignore", timeout: 30000 });
  const client = new ConvexHttpClient(match[0]), ref = name => makeFunctionReference(`marketing_reservation_qualify:${name}`);
  const promo = makeFunctionReference("promo:marketingSetActive"), id = await client.mutation(ref("seed"), {}), terms = await client.query(ref("terms"), { id });
  const email = "synthetic-campaign@example.invalid";
  const competing = await Promise.allSettled([client.mutation(ref("reserve"), { email, terms }), client.mutation(ref("reserve"), { email, terms })]);
  const successful = competing.filter(result => result.status === "fulfilled"), rejected = competing.filter(result => result.status === "rejected");
  assert.equal(successful.length, 1); assert.equal(rejected.length, 1); assert.equal(rejected[0].reason?.data?.code, "CHECKOUT_PROMO_UNAVAILABLE");
  assert.equal(await client.query(ref("count"), {}), 1);
  await client.mutation(ref("paid"), { id: successful[0].value });
  await assert.rejects(client.mutation(ref("reserve"), { email, terms }), error => error?.data?.code === "CHECKOUT_PROMO_UNAVAILABLE");
  await client.mutation(ref("cancelPaid"), { id: successful[0].value });
  await assert.rejects(client.mutation(ref("reserve"), { email, terms }), error => error?.data?.code === "CHECKOUT_PROMO_UNAVAILABLE");
  await client.mutation(promo, { token, projectId, code: "fixture20", active: false });
  await client.mutation(promo, { token, projectId, code: "fixture20", active: true });
  await assert.rejects(client.mutation(ref("reserve"), { email: "another@example.invalid", terms }), error => error?.data?.code === "CHECKOUT_PROMO_UNAVAILABLE");
  const refreshed = await client.query(ref("terms"), { id });
  await client.mutation(ref("reserve"), { email: "another@example.invalid", terms: refreshed });
  assert.equal(await client.query(ref("count"), {}), 2);
  console.log("PASS isolated Convex campaign reservation: competing attempts, paid verification, reactivation and refreshed terms.");
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (child?.pid) {
    try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    for (let attempt = 0; attempt < 50 && child.exitCode === null && child.signalCode === null; attempt++) await delay(100);
    if (child.exitCode === null && child.signalCode === null) try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  fs.rmSync(workspace, { recursive: true, force: true });
});
