const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { ConvexHttpClient } = require('convex/browser');
const { makeFunctionReference } = require('convex/server');
const fixturePostcodeLookup = require('./lib/fixturePostcodeLookup.cjs');

if (process.env.DBC_LOCAL_NETWORK_ISOLATED !== '1') {
  const isolated = spawn('unshare', ['-n', 'sh', '-c', 'ip link set lo up && exec "$@"', 'sh', process.execPath, __filename, ...process.argv.slice(2)], {env:{...process.env,DBC_LOCAL_NETWORK_ISOLATED:'1'},stdio:'inherit'});
  isolated.once('exit', code => { process.exitCode = code ?? 1; });
  return;
}

const root = path.resolve(__dirname, '..');
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-membership-browser-'));
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
let backend, website, chrome;

async function main() {
  for (const name of ['convex', 'shared', 'src/lib', 'src/components/admin']) fs.cpSync(path.join(root, name), path.join(workspace, name), { recursive: true });
  for (const name of ['package.json', 'tsconfig.json']) fs.copyFileSync(path.join(root, name), path.join(workspace, name));
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(workspace, 'node_modules'), 'dir');
  fs.rmSync(path.join(workspace, 'convex/crons.ts'), { force: true });
  fs.writeFileSync(path.join(workspace, 'convex/siteHttp.ts'), 'import { httpAction } from "./_generated/server";\nexport const siteRequest = httpAction(async () => new Response(null, { status: 404 }));\n');
  fs.writeFileSync(path.join(workspace, 'convex/siteHttpNode.ts'), '"use node";\nimport { v } from "convex/values";\nimport { internalAction } from "./_generated/server";\nexport const handleSiteRequest = internalAction({ args: { method: v.string(), url: v.string(), headers: v.array(v.array(v.string())), bodyBase64: v.optional(v.string()) }, handler: async () => ({ status: 404, headers: [], bodyBase64: "" }) });\n');
  fixturePostcodeLookup(workspace, ['SW1A1AA', 'W1A1AA']);
  fs.copyFileSync(path.join(root, 'scripts/fixtures/membership-browser-local.ts.fixture'), path.join(workspace, 'convex/membership_browser_fixture.ts'));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_AGENT_MODE: 'anonymous', XDG_CONFIG_HOME: path.join(workspace, 'config') };
  const cachedBackends=fs.readdirSync(path.join(os.homedir(),'.cache/convex/binaries')).filter(version=>fs.existsSync(path.join(os.homedir(),'.cache/convex/binaries',version,'convex-local-backend'))).sort();
  assert(cachedBackends.length,'A cached local Convex binary is required before network isolation');
  const offlineGuard=path.join(workspace,'offline-guard.cjs');
  fs.writeFileSync(offlineGuard,`const originalFetch=global.fetch;global.fetch=(input,init)=>{const url=new URL(input instanceof URL?input.href:typeof input==='string'?input:input.url);if(url.href==='https://version.convex.dev/v1/local_backend_version')return Promise.resolve(new Response(JSON.stringify({version:${JSON.stringify(cachedBackends.at(-1))}}),{status:200,headers:{'content-type':'application/json'}}));if(!['127.0.0.1','localhost','::1'].includes(url.hostname))throw Error('External requests are blocked in this fixture');return originalFetch(input,init)};`);
  env.NODE_OPTIONS=`--require=${offlineGuard}`;
  const backendEnv = { ...env, DATABASE_UDF_USER_TIMEOUT_SECONDS: '5' };
  backend = spawn(path.join(root, 'node_modules/.bin/convex'), ['dev', '--typecheck', 'disable', '--codegen', 'disable', '--tail-logs', 'disable','--local-backend-version',cachedBackends.at(-1)], { cwd: workspace, env: backendEnv, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  backend.stdout.on('data', data => { output += data; });
  backend.stderr.on('data', data => { output += data; });
  const readyDeadline = Date.now() + 5 * 60_000;
  while (Date.now() < readyDeadline && !output.includes('Convex functions ready!') &&
         !output.includes('✘ [ERROR]') && backend.exitCode === null && backend.signalCode === null) {
    await sleep(1000);
  }
  const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
  if (!match || !output.includes('[Local]') || !output.includes('Convex functions ready!')) throw Error(`Anonymous backend did not start: ${output.slice(-3000)}`);
  console.log('Anonymous Convex is ready; seeding checkout fixtures.');
  const config = fs.readFileSync(path.join(workspace, '.env.local'), 'utf8');
  assert(config.includes(match[0]) && /CONVEX_DEPLOYMENT=anonymous:/.test(config), 'Only a disposable loopback backend is allowed');
  const client = new ConvexHttpClient(match[0]);
  const fixture = await client.mutation(makeFunctionReference('membership_browser_fixture:seed'), {});
  const listings = await client.query(makeFunctionReference('catalog:listListings'), {});
  assert(listings.some(listing => listing._id === fixture.listingId), 'The real catalog returns the synthetic listing');
  const future = new Date(Date.now() + 60 * 86400000);
  const start = Date.UTC(future.getUTCFullYear(), future.getUTCMonth(), future.getUTCDate()), end = start + 2 * 86400000;
  const items = [{ listingId: fixture.listingId, start, end, pickupTime: '10:00', returnTime: '17:00', qty: 1 }];
  const stock = await client.action(makeFunctionReference('sync:refreshCartStock'), { items });
  assert.equal(stock.lines[0].ok, true, 'The real stock handler checks the cached synthetic inventory');
  const cli = path.join(root, 'node_modules/.bin/convex');
  for (const [key, value] of Object.entries({RENTAL_CHECKOUT_ENABLED:'true',SETUP_INTENT_SECURITY_POLICY_ENABLED:'true',INVOICE_SECRET:'fixture-invoice-secret-12345678901234567890',INBOUND_REPLY_ADDRESS:'gaffer@example.invalid',SHARED_STOCK_CHECKOUT_AUTHORITY_READY:'enabled',SHARED_STOCK_BRIDGE_EXPERIMENTAL:'true',SHARED_STOCK_WEBSITE_SECRET:'fixture-stock-authority-secret-12345678901234567890',RMV2_WEBHOOK_URL:'https://fixture.convex.site/dbcinema/booking-sync'}))
    execFileSync(cli, ['env', 'set', key, value], { cwd:workspace, env, stdio:'pipe' });
  assert.equal((await client.query(makeFunctionReference('settings:get'), {})).rentalCheckoutEnabled,true,'The fixture must exercise the enabled checkout branch');
  const quote = await client.action(makeFunctionReference('checkout:priceQuote'), { items, customerEmail: '', fulfilment: 'pickup', protection: 'verify' });
  assert(quote.recommendations.some(offer => offer.netSaving > 0), 'The real pricing handler produces an applicable membership offer');
  const siteEnv = {...env, NEXT_PUBLIC_CONVEX_URL:match[0], DBC_CONVEX_URL:match[0], NEXT_TELEMETRY_DISABLED:'1'};
  const siteRoot=path.join(workspace,'site');
  fs.cpSync(root,siteRoot,{recursive:true,filter:source=>!['node_modules','.next','.git','graphify-out'].includes(path.basename(source))});
  fs.symlinkSync(path.join(root,'node_modules'),path.join(siteRoot,'node_modules'),'dir');
  const headersPath=path.join(siteRoot,'shared/securityHeaders.cjs'),originalHeaders=fs.readFileSync(headersPath,'utf8');
  const localHeaders=originalHeaders.replace("connect-src 'self' https: wss:",`connect-src 'self' https: wss: ${match[0]} ws://127.0.0.1:${match[1]}`);
  assert.notEqual(localHeaders,originalHeaders,'Only the disposable site copy permits the local test backend');
  fs.writeFileSync(headersPath,localHeaders);
  const build = spawn(path.join(root,'node_modules/.bin/next'), ['build','--webpack'], {cwd:siteRoot,env:siteEnv,stdio:'inherit'});
  const buildCode = await new Promise(resolve => build.once('exit',resolve));
  assert.equal(buildCode,0,'The production app builds against the anonymous local backend');
  const sitePort = 41795, chromePort = 9224;
  await client.mutation(makeFunctionReference('membership_browser_fixture:refresh'), {});
  website = spawn(path.join(root,'node_modules/.bin/next'),['start','--hostname','127.0.0.1','--port',String(sitePort)],{cwd:siteRoot,env:siteEnv,stdio:'ignore'});
  const profile=path.join(workspace,'chrome');
  chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: '/opt/google/chrome/chrome', debuggingPort: chromePort, extraFlags: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] })).chrome;
  for (let attempt=0;attempt<120;attempt++) {
    try { if ((await fetch(`http://127.0.0.1:${sitePort}/cart`)).ok && (await fetch(`http://127.0.0.1:${chromePort}/json/version`)).ok) break; } catch {}
    if (attempt===119) throw Error('Isolated website and browser did not become ready');
    await sleep(1000);
  }
  // Use the same isolated site for targeted draft retesting. CI runs all suites by default.
  if (process.argv.includes('--draft-only')) {
    const draft = spawn(process.execPath, [path.join(root, 'scripts/test-checkout-draft-browser.cjs')], {
      cwd: root,
      env: {
        ...siteEnv,
        DBC_CHECKOUT_ROOT: `http://127.0.0.1:${sitePort}`,
        DBC_CDP_URL: `http://127.0.0.1:${chromePort}`,
        DBC_CHECKOUT_SCREENSHOTS: path.join(workspace, 'draft'),
      },
      stdio: 'inherit',
    });
    assert.equal(await new Promise(resolve => draft.once('exit', resolve)), 0, 'Checkout draft browser regression passes on the isolated backend');
    return;
  }
  const test = spawn(process.execPath,[path.join(root,'scripts/test-membership-browser.cjs')],{cwd:root,env:{...siteEnv,DBC_BROWSER_ROOT:`http://127.0.0.1:${sitePort}`,DBC_CDP_URL:`http://127.0.0.1:${chromePort}`},stdio:'inherit'});
  assert.equal(await new Promise(resolve=>test.once('exit',resolve)),0,'Full membership browser regression passes on the isolated backend');
  console.log('PASS full membership browser regression against anonymous local Convex.');
  await client.mutation(makeFunctionReference('membership_browser_fixture:refresh'), {});
  const boundary=spawn(process.execPath,[path.join(root,'scripts/test-checkout-boundary-browser.cjs')],{cwd:root,env:{...siteEnv,DBC_CHECKOUT_ROOT:`http://127.0.0.1:${sitePort}`,DBC_CDP_URL:`http://127.0.0.1:${chromePort}`,DBC_CHECKOUT_SCREENSHOTS:path.join(workspace,'boundary')},stdio:'inherit'});
  assert.equal(await new Promise(resolve=>boundary.once('exit',resolve)),0,'Checkout boundary browser regression passes on the isolated backend');
  await client.mutation(makeFunctionReference('membership_browser_fixture:refresh'), {});
  const draft=spawn(process.execPath,[path.join(root,'scripts/test-checkout-draft-browser.cjs')],{cwd:root,env:{...siteEnv,DBC_CHECKOUT_ROOT:`http://127.0.0.1:${sitePort}`,DBC_CDP_URL:`http://127.0.0.1:${chromePort}`,DBC_CHECKOUT_SCREENSHOTS:path.join(workspace,'draft')},stdio:'inherit'});
  assert.equal(await new Promise(resolve=>draft.once('exit',resolve)),0,'Checkout draft browser regression passes on the isolated backend');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  for (const child of [website,chrome]) if (child?.pid && child.exitCode === null) child.kill('SIGTERM');
  if (backend?.pid) {
    try { process.kill(-backend.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    for (let attempt = 0; attempt < 50 && backend.exitCode === null && backend.signalCode === null; attempt++) await sleep(100);
    if (backend.exitCode === null && backend.signalCode === null) try { process.kill(-backend.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
  fs.rmSync(workspace, { recursive: true, force: true });
});
