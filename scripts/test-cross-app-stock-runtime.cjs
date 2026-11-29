const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const { ConvexHttpClient } = require('convex/browser');
const { makeFunctionReference } = require('convex/server');
const { payTestCheckout } = require('./lib/stripeTestCheckout.cjs');
const { copySourceSnapshot, digestEntries, sourceEntries } = require('./lib/stockHarnessProvenance.cjs');

const website = path.resolve(__dirname, '..');
if (!process.env.SYNTHETIC_MANAGER_REPO) throw Error('Set SYNTHETIC_MANAGER_REPO explicitly to the Rental Manager checkout under test.');
const manager = path.resolve(process.env.SYNTHETIC_MANAGER_REPO);
const qualifies = candidate => {
  const handler = path.join(candidate, 'convex', 'dbcinema_shared_stock.ts');
  const swaps = path.join(candidate, 'convex', 'dbcinema_shared_stock_swaps.ts');
  const schema = path.join(candidate, 'convex', 'schema.ts');
  const releaseSource = [handler, swaps].filter(file => fs.existsSync(file)).map(file => fs.readFileSync(file, 'utf8')).join('\n');
  return fs.existsSync(handler) && fs.existsSync(schema) &&
    releaseSource.includes('renter_declined_before_execution') &&
    fs.readFileSync(schema, 'utf8').includes('dbcinema_shared_stock_claims: defineTable');
};
if (!qualifies(manager)) throw Error(`SYNTHETIC_MANAGER_REPO must point to a Rental Manager checkout with the decline-release contract and dbcinema_shared_stock_claims table: ${manager}`);

function sourceCommit(root) {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return 'unavailable'; }
}
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-cross-stock-'));
const children = [];
let syntheticProvider;
let syncProxy;
let testStripe;const testIntents=new Set(),testSessions=new Set();
const sleep = delay => new Promise(resolve => setTimeout(resolve, delay));
const run = promisify(execFile);
const secret = 'synthetic-stock-secret-12345678901234567890';
let cleaned = false;
const offline = process.env.SYNTHETIC_OFFLINE === 'true';
let offlinePreload;
if (offline) {
  if (process.env.STRIPE_TEST_SECRET_KEY) throw Error('Offline fixtures cannot use Stripe credentials.');
  if (process.platform !== 'linux' || fs.readlinkSync('/proc/self/ns/net') === fs.readlinkSync('/proc/1/ns/net')) throw Error('Offline fixtures require a separate Linux network namespace.');
  const cache = path.join(os.homedir(), '.cache', 'convex');
  const version = JSON.parse(fs.readFileSync(path.join(cache, 'dashboard', 'config.json'), 'utf8')).version;
  if (typeof version !== 'string' || !/^precompiled-[a-zA-Z0-9-]+$/.test(version) || !fs.existsSync(path.join(cache, 'binaries', version, 'convex-local-backend'))) throw Error('A cached local Convex backend version is required.');
  offlinePreload = path.join(workspace, 'offline-fetch.cjs');
  fs.writeFileSync(offlinePreload, `const fetchOriginal=globalThis.fetch;globalThis.fetch=(input,...args)=>{const target=input instanceof Request?input.url:String(input);if(target==='https://version.convex.dev/v1/local_backend_version')return Promise.resolve(new Response(JSON.stringify({version:${JSON.stringify(version)}}),{headers:{'content-type':'application/json'}}));const url=new URL(target);if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')return Promise.reject(Error('External fetch blocked by isolated fixture: '+url.hostname+url.pathname));return fetchOriginal(input,...args)};`);
  console.log(`OFFLINE cached-backend=${version}; npm=cache-only; network=separate namespace; dependency-content=unverified`);
}

async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  if(testStripe){
    for(const id of testSessions)try{const session=await testStripe.checkout.sessions.retrieve(id);if(session.livemode)throw Error('Refusing live session');if(session.status==='open')await testStripe.checkout.sessions.expire(id);const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;if(intent)testIntents.add(intent)}catch(error){console.error('Test session cleanup failed:',error.message);process.exitCode=1;}
    for(const id of testIntents)try{const payment=await testStripe.paymentIntents.retrieve(id);if(payment.livemode)throw Error('Refusing live payment');const refunds=await testStripe.refunds.list({payment_intent:id,limit:100});const returned=refunds.data.filter(r=>r.status==='succeeded'||r.status==='pending').reduce((sum,r)=>sum+r.amount,0);const left=payment.amount_received-returned;if(left>0)await testStripe.refunds.create({payment_intent:id,amount:left,metadata:{fixture:'synthetic_cross_stock_cleanup'}},{idempotencyKey:`synthetic-cross-cleanup-${id}`});let complete=false;for(let i=0;i<20;i++){const current=await testStripe.refunds.list({payment_intent:id,limit:100});if(current.data.filter(r=>r.status==='succeeded').reduce((sum,r)=>sum+r.amount,0)===payment.amount_received){complete=true;break}await sleep(1000)}if(!complete)throw Error('Test refund has not reached succeeded status');}catch(error){console.error('Test payment cleanup failed:',error.message);process.exitCode=1;}
  }
  if (syncProxy) await new Promise(resolve => syncProxy.close(resolve));
  if (syntheticProvider) await new Promise(resolve => syntheticProvider.close(resolve));
  for (const child of children) if (child.pid) { try { process.kill(-child.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
  for (let attempt = 0; attempt < 50 && children.some(child => child.exitCode === null && child.signalCode === null); attempt++) await sleep(100);
  for (const child of children) if (child.pid && child.exitCode === null && child.signalCode === null) { try { process.kill(-child.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
  fs.rmSync(workspace, { recursive: true, force: true });
}
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.once(signal, () => { cleanup().finally(() => process.exit(code)); });

async function launch(name, source, fixture) {
  const dir = path.join(workspace, name);
  fs.mkdirSync(dir);
  const sourceHash = copySourceSnapshot(source, dir);
  console.log(`SOURCE ${name}: ${source} commit=${sourceCommit(source)} copied-source-sha256=${sourceHash}`);
  fs.symlinkSync(path.join(source, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  fs.copyFileSync(path.join(__dirname, 'fixtures', fixture), path.join(dir, 'convex', 'cross_stock_fixture.ts'));
  if (name === 'website') {
    fs.copyFileSync(path.join(__dirname, 'fixtures', 'cross-stock-bridge.ts.fixture'), path.join(dir, 'convex', 'sharedStockBridge.ts'));
    fs.copyFileSync(path.join(__dirname, 'fixtures', 'cross-stock-stripe.ts.fixture'), path.join(dir, 'convex', 'cross_stock_stripe.ts'));
    const payments = path.join(dir, 'convex', 'rentalSwapPayments.ts');
    const source = fs.readFileSync(payments, 'utf8');
    if (!source.includes('import Stripe from "stripe";')) throw Error('The synthetic payment adapter no longer matches the real payment handler.');
    fs.writeFileSync(payments, source.replace('import Stripe from "stripe";', 'import Stripe from "./cross_stock_stripe";'));
    const syncQueue = path.join(dir, 'convex', 'lib', 'rmv2SyncQueue.ts');
    const syncSource = fs.readFileSync(syncQueue, 'utf8');
    const scheduledPush = 'await ctx.scheduler.runAfter(0, internal.rmv2_webhook.push, { bookingId });';
    if (!syncSource.includes(scheduledPush)) throw Error('The synthetic runtime fixture could not isolate automatic RMV2 scheduling.');
    // This integration test drives every delivery explicitly so its lost-response and race assertions are deterministic.
    fs.writeFileSync(syncQueue, syncSource.replace(scheduledPush, '// Manual delivery is controlled by the synthetic test transport.'));
    fs.writeFileSync(path.join(dir, 'convex', 'lib', 'rentalSwapAuthority.ts'), 'export function swapAuthorityAvailable() { return true; }\nexport function rentalItemSwapFeatureReady() { return process.env.RENTAL_ITEM_SWAP_ENABLED === "true" && process.env.RMV2_OUTBOUND_ENABLED !== "false" && swapAuthorityAvailable(); }\nexport function assertSwapAuthorityAvailable() {}\n');
  }
  fs.rmSync(path.join(dir, 'convex', 'crons.ts'), { force: true });
  console.log(`RUNTIME ${name}: adapted-source-sha256=${digestEntries(dir, sourceEntries)}; dependency-content=unverified`);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_AGENT_MODE: 'anonymous', XDG_CONFIG_HOME: path.join(dir, 'config'), ...(offline ? {NODE_OPTIONS: `--require=${offlinePreload}`, npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false'} : {}) };
  // A manager checkout can pin an older CLI that still requires interactive
  // account setup for local deployments. Permit this isolated test to use the
  // website's already-installed CLI without changing either source checkout.
  const cli = process.env.SYNTHETIC_CONVEX_CLI
    ? path.resolve(process.env.SYNTHETIC_CONVEX_CLI)
    : path.join(offline ? website : source, 'node_modules/.bin/convex');
  if (!fs.existsSync(cli)) throw Error(`Synthetic Convex CLI not found: ${cli}`);
  const child = spawn(cli, ['dev', '--typecheck', 'disable', '--codegen', 'disable', '--tail-logs', 'disable', ...(process.env.SYNTHETIC_CONVEX_VERBOSE === 'true' ? ['--verbose'] : [])], { cwd: dir, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let output = '';
  const capture = data => { output += data; if (process.env.SYNTHETIC_CONVEX_VERBOSE === 'true') process.stderr.write(`[${name}] ${data}`); };
  child.stdout.on('data', capture); child.stderr.on('data', capture);
  for (let attempt = 0; attempt < 180 && !output.includes('Convex functions ready!') && !output.includes('✘ [ERROR]') && child.exitCode === null && child.signalCode === null; attempt++) await sleep(1000);
  const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
  const localConfig = path.join(dir, '.convex', 'local', 'default', 'config.json');
  if (!output.includes('Convex functions ready!') || !(output.includes('[Local]') || output.includes('Configured a local deployment')) || !fs.existsSync(localConfig) || !match) throw Error(`${name} isolated backend failed: ${output.slice(-1500)}`);
  return { dir, cli, env, client: new ConvexHttpClient(match[0]), site: `http://127.0.0.1:${Number(match[1]) + 1}/dbcinema/shared-stock` };
}

async function runFirstImport(siteBackend,managerBackend,seed,inspect) {
  for (const key of ['SHARED_STOCK_RECOVERY_EXPERIMENTAL', 'SHARED_STOCK_FENCE_QUALIFICATION_EXPERIMENTAL']) await run(managerBackend.cli, ['env', 'set', key, 'true'], { cwd: managerBackend.dir, env: managerBackend.env });
  for (const key of ['SHARED_STOCK_QUARANTINE_EXPERIMENTAL', 'SHARED_STOCK_RECOVERY_EXPERIMENTAL', 'SYNTHETIC_LOSE_RECOVERY_RESPONSE']) await run(siteBackend.cli, ['env', 'set', key, 'true'], { cwd: siteBackend.dir, env: siteBackend.env });
  const recoveryItem=await managerBackend.client.mutation(seed,{});
  const fixture=await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedFirstImport'),{managerItemId:recoveryItem,start:Date.UTC(2031,0,1),end:Date.UTC(2031,0,1)});
  const bookingId=String(fixture.booking);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedRecoveryFence'),{bookingId,fingerprint:'a'.repeat(64)});
  const recover=makeFunctionReference('cross_stock_fixture:reserveFirstImport'),inspectRecovery=makeFunctionReference('cross_stock_fixture:inspectFirstImport');
  await assert.rejects(siteBackend.client.action(recover,{managerEpoch:3}),/reservation is uncertain/);
  assert.equal((await siteBackend.client.query(inspectRecovery,fixture)).receipt.length,0,'A lost response does not invent a local receipt');
  const committed=(await managerBackend.client.query(inspect,{})).claims.filter(row=>row.booking_id===bookingId);
  assert.equal(committed.length,1,'The Manager committed the claim before the response was lost');assert.equal(committed[0].holdsStock,true);
  await run(siteBackend.cli,['env','set','SYNTHETIC_LOSE_RECOVERY_RESPONSE','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  assert.deepEqual(await siteBackend.client.action(recover,{managerEpoch:3}),{status:'reserved_needs_reconciliation',recoveryAuthorized:false});
  const local=await siteBackend.client.query(inspectRecovery,fixture);
  assert.equal(local.receipt.length,1);assert.equal(local.booking.status,'pending_verification');
  const recorded=local.receipt[0],windows=JSON.parse(recorded.stockFingerprint);
  const request={operation:'reserveRecoveryFirstImport',args:{bookingId,bookingRevision:recorded.revision,warningRevision:recorded.warningRevision,warningFingerprint:recorded.warningFingerprint,evidenceFingerprint:'c'.repeat(64),managerEpoch:recorded.managerEpoch,items:windows.map(([itemId,start,end,quantity])=>({itemId,start,returnAt:end-3600000,quantity}))}};
  assert.equal((await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:send'),{request,site:managerBackend.site,loseResponse:false})).status,'unknown','Changed recovery evidence cannot reuse the held Manager claim');
  const claims=(await managerBackend.client.query(inspect,{})).claims.filter(row=>row.booking_id===bookingId);
  assert.equal(claims.length,1);assert.equal(claims[0].holdsStock,true);
  console.log('PASS actual first-import recovery orchestration: lost response replays one held Manager claim and records one site receipt without authorizing release.');
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:approveFirstImport'),fixture);
  const projection=await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:projectFirstImport'),fixture);
  assert.equal(projection.stockRecoveryReceipt.version,2);
  assert.equal(projection.stockRecoveryReceipt.priorEvidenceFingerprint,recorded.evidenceFingerprint);
  const imported=await managerBackend.client.action(makeFunctionReference('cross_stock_fixture:convert'),{booking:projection});
  assert.equal(imported.receipts[0].outcome,'applied');
  const converted=(await managerBackend.client.query(inspect,{})).claims.filter(row=>row.booking_id===bookingId);
  assert.equal(converted.length,1);assert.equal(converted[0].state,'converted');assert.equal(converted[0].holdsStock,false);
  const prepare=makeFunctionReference('cross_stock_fixture:prepareFirstImportRelease');
  assert.deepEqual(await siteBackend.client.action(prepare,{managerEpoch:3}),{status:'prepared_only',releaseAuthorized:false});
  assert.deepEqual(await siteBackend.client.action(prepare,{managerEpoch:3}),{status:'prepared_only',releaseAuthorized:false});
  const after=await siteBackend.client.query(inspectRecovery,fixture);
  assert.equal(after.receipt.length,1);assert.equal(after.generation.minimumManagerEpoch,4);
  console.log('PASS isolated website-to-Manager successor import and preparation: one reservation, replay safe, release remains unauthorized.');
}

async function main() {
  console.log(`HARNESS sha256=${digestEntries(website, ['scripts/test-cross-app-stock-runtime.cjs', 'scripts/lib/stockHarnessProvenance.cjs', 'scripts/lib/stripeTestCheckout.cjs', 'scripts/fixtures/cross-stock-manager.ts.fixture', 'scripts/fixtures/cross-stock-website.ts.fixture', 'scripts/fixtures/cross-stock-bridge.ts.fixture', 'scripts/fixtures/cross-stock-stripe.ts.fixture'])}`);
  const managerBackend = await launch('manager', manager, 'cross-stock-manager.ts.fixture');
  for (const [key, value] of [['DBCINEMA_SHARED_STOCK_ENABLED', 'true'], ['SHARED_STOCK_AUTHORITY_EXPERIMENTAL', 'true'], ['SHARED_STOCK_RECEIPT_CONVERSION_EXPERIMENTAL', 'true'], ['DBCINEMA_SHARED_STOCK_SECRET', secret], ['SHARED_STOCK_WEBSITE_SECRET', secret], ['DBCINEMA_WEBHOOK_SECRET', 'synthetic-sync-secret'], ['BETTER_AUTH_SECRET', 'synthetic-auth-secret-12345678901234567890']]) await run(managerBackend.cli, ['env', 'set', key, value], { cwd: managerBackend.dir, env: managerBackend.env });
  const siteBackend = await launch('website', website, 'cross-stock-website.ts.fixture');
  for (const [key, value] of [['ADMIN_TOKEN', 'synthetic-test-admin-only'], ['RENTAL_ITEM_SWAP_ENABLED', 'true'], ['SHARED_STOCK_BRIDGE_EXPERIMENTAL', 'true'], ['RMV2_OUTBOUND_ENABLED', 'false'], ['SYNTHETIC_STOCK_SITE', managerBackend.site]]) await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  const testKey = process.env.STRIPE_TEST_SECRET_KEY;
  if (testKey) {
    if (!/^(sk|rk)_test_/.test(testKey)) throw Error('Only a Stripe test-mode secret is accepted.');
    const envFile = path.join(workspace, 'test-provider.env');
    fs.writeFileSync(envFile, `STRIPE_SECRET_KEY=${testKey}\n`, { mode: 0o600 });
    try { await run(siteBackend.cli, ['env', 'set', '--from-file', envFile], { cwd: siteBackend.dir, env: siteBackend.env }); } finally { fs.rmSync(envFile, { force: true }); }
  }
  const seed = makeFunctionReference('cross_stock_fixture:seed'), inspect = makeFunctionReference('cross_stock_fixture:inspect'), send = makeFunctionReference('cross_stock_fixture:send');
  if(process.env.SYNTHETIC_FIRST_IMPORT_ONLY==='true'){await runFirstImport(siteBackend,managerBackend,seed,inspect);return;}
  const itemId = await managerBackend.client.mutation(seed, {});
  const start = Date.UTC(2031, 0, 1, 10), returnAt = Date.UTC(2031, 0, 1, 18);
  const request = id => ({ operation: 'acquire', args: { requestId: id, items: [{ itemId, start, returnAt, quantity: 1 }] } });
  const call = (request, loseResponse = false) => siteBackend.client.action(send, { request, site: managerBackend.site, loseResponse });
  const unauthorized = await fetch(managerBackend.site, { method: 'POST', headers: { 'x-shared-stock-token': 'incorrect' }, body: '{}' });
  assert.equal(unauthorized.status, 401, `Unexpected authentication response: ${await unauthorized.text()}`);
  const first = request('cross-app-booking-000001');
  const lost = await call(first, true);
  assert.equal(lost.status, 'unknown');
  const retried = await call(first);
  assert.equal(retried.status, 'confirmed'); assert.equal(retried.result.replayed, true);
  const competing = await call(request('cross-app-swap-00000001'));
  assert.equal(competing.status, 'capacity_conflict');

  const execution = { operation: 'beginExecution', args: { id: retried.result.requestId, fingerprint: retried.result.fingerprint, executionKey: 'booking-execution-000001' } };
  const external = await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'), { itemId });
  assert.equal((await call(execution)).status, 'capacity_conflict');
  assert.equal((await managerBackend.client.query(inspect, {})).requests.find(row => row._id === retried.result.requestId).state, 'prepared');
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'), { reservationId: external });
  assert.equal((await call(execution)).status, 'confirmed');
  const release = { operation: 'releasePrepared', args: { id: retried.result.requestId, fingerprint: retried.result.fingerprint, reason: 'withdrawn_before_execution' } };
  assert.equal((await call(release)).status, 'unknown');
  const state = await managerBackend.client.query(inspect, {});
  assert.equal(state.claims.length, 1); assert.equal(state.requests.length, 1); assert.equal(state.requests[0].state, 'execution_started');
  const concurrentItemId = await managerBackend.client.mutation(seed, {});
  const contender = id => ({ operation: 'acquire', args: { requestId: id, items: [{ itemId: concurrentItemId, start, returnAt, quantity: 1 }] } });
  const race = await Promise.all([call(contender('race-booking-00000001')), call(contender('race-swap-000000000001'))]);
  assert.equal(race.filter(result => result.status === 'confirmed').length, 1);
  assert.equal(race.filter(result => result.status === 'capacity_conflict').length, 1);
  const afterRace = await managerBackend.client.query(inspect, {});
  assert.equal(afterRace.claims.length, 2);

  const declinedItemId = await managerBackend.client.mutation(seed, {});
  const declinedSwap = { operation: 'acquire', args: { requestId: 'cross-app-declined-swap-0001', items: [{ itemId: declinedItemId, start, returnAt, quantity: 1 }] } };
  const declinedClaim = await call(declinedSwap);
  assert.equal(declinedClaim.status, 'confirmed');
  const declinedRelease = { operation: 'releasePrepared', args: { id: declinedClaim.result.requestId, fingerprint: declinedClaim.result.fingerprint, reason: 'renter_declined_before_execution' } };
  const releasedDeclinedClaim = await call(declinedRelease);
  assert.equal(releasedDeclinedClaim.status, 'confirmed');
  assert.equal(releasedDeclinedClaim.result.state, 'released');
  const replayedDeclineRelease = await call(declinedRelease);
  assert.equal(replayedDeclineRelease.status, 'confirmed');
  assert.equal(replayedDeclineRelease.result.replayed, true);
  assert.equal((await call({ operation: 'acquire', args: { requestId: 'cross-app-declined-retry-0001', items: [{ itemId: declinedItemId, start, returnAt, quantity: 1 }] } })).status, 'confirmed');

  const releaseOld = await managerBackend.client.mutation(seed, {}), releaseNew = await managerBackend.client.mutation(seed, {});
  const releaseSwapId = 'syntheticcompensated123', releaseBookingId = 'synthetic-original-booking';
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedOriginal'), { itemId: releaseOld, bookingId: releaseBookingId, start, returnAt });
  const releaseClaim = await call({ operation: 'acquire', args: { requestId: `swap_${releaseSwapId}`, bookingId: releaseBookingId, items: [{ itemId: releaseNew, start, returnAt, quantity: 1 }] } });
  assert.equal(releaseClaim.status, 'confirmed');
  const releaseExecution = { id: releaseClaim.result.requestId, fingerprint: releaseClaim.result.fingerprint, executionKey: `swap_execution_${releaseSwapId}` };
  assert.equal((await call({ operation: 'beginExecution', args: releaseExecution })).status, 'confirmed');
  const releaseEvidence = { swapId: releaseSwapId, bookingId: releaseBookingId, bookingRevision: 3, paymentIntentId: 'pi_fixture1', refundId: 're_fixture1', refundStatus: 'succeeded', amountPence: 500, refundAttemptedAt: Date.now(), windows: [{ itemId: releaseOld, start, end: returnAt + 3600000, quantity: 1 }] };
  const releaseRequest = { operation: 'releaseCompensated', args: { ...releaseExecution, evidence: releaseEvidence } };
  const checkRelease = { operation: 'checkCompensatedRelease', args: releaseRequest.args };
  assert.equal((await call(checkRelease)).status,'unknown', 'An unconfirmed manager check is not proof that the compensated stock release completed.');
  assert.equal((await managerBackend.client.query(inspect,{})).requests.find(row=>row._id===releaseExecution.id).state,'execution_started');
  assert.equal((await call({ ...releaseRequest, args: { ...releaseRequest.args, evidence: { ...releaseEvidence, bookingRevision: 2 } } })).status, 'unknown');
  assert.equal((await call(releaseRequest, true)).status, 'unknown');
  const releaseReplay = await call(releaseRequest); assert.equal(releaseReplay.status, 'confirmed'); assert.equal(releaseReplay.result.replayed, true);
  assert.equal((await call(checkRelease)).result.state,'compensated_released');
  const changedReleaseCheck=await call({...checkRelease,args:{...checkRelease.args,evidence:{...releaseEvidence,refundId:'re_other1'}}});assert.equal(changedReleaseCheck.status,'unknown','Mismatched compensation evidence must not affirm whether stock was released.');
  assert.equal((await call({ ...releaseRequest, args: { ...releaseRequest.args, evidence: { ...releaseEvidence, refundId: 're_other1' } } })).status, 'unknown');
  const releasedState = await managerBackend.client.query(inspect, {});
  assert.equal(releasedState.requests.find(row => row._id === releaseExecution.id).state, 'compensated_released');
  assert.equal(releasedState.claims.find(row => row.requestId === releaseExecution.id)?.holdsStock, false, 'Keep the idempotency receipt while releasing its stock hold.');
  console.log('PASS synthetic compensated claim release: stale evidence rejected and a lost response replays the exact original release.');
  const oldManagerId = await managerBackend.client.mutation(seed, {}), newManagerId = await managerBackend.client.mutation(seed, {});
  const seedSwap = makeFunctionReference('cross_stock_fixture:seedSwap'), applySwap = makeFunctionReference('cross_stock_fixture:applySwap'), inspectSwap = makeFunctionReference('cross_stock_fixture:inspectSwap'), convert = makeFunctionReference('cross_stock_fixture:convert');
  const seedOriginal = makeFunctionReference('cross_stock_fixture:seedOriginal');
  const createSwap = async args => {
    const booking = await siteBackend.client.mutation(seedSwap, args);
    await managerBackend.client.mutation(seedOriginal, { itemId: args.oldManagerId, bookingId: booking.bookingId, start: booking.start, returnAt: booking.returnAt, revision: 0 });
    return booking;
  };
  const preview = makeFunctionReference('rentalSwapState:preview'), propose = makeFunctionReference('rentalSwapState:propose'), accept = makeFunctionReference('rentalSwapPayments:accept');
  const swap = await createSwap({ oldManagerId, newManagerId });
  const swapDate = new Date(swap.start).toISOString().slice(0, 10);
  const proposalArgs = { token: 'synthetic-test-admin-only', bookingId: swap.bookingId, lineIndex: 0, newListingId: swap.newId };
  await assert.rejects(siteBackend.client.query(preview, proposalArgs), /temporarily unavailable/, 'A live item-change quote must fail closed while Rental Manager sync is paused.');
  await run(siteBackend.cli, ['env', 'set', 'RMV2_OUTBOUND_ENABLED', 'true'], { cwd: siteBackend.dir, env: siteBackend.env });
  const quote = await siteBackend.client.query(preview, proposalArgs); assert.equal(quote.quote.deltaPence, 0);
  const swapId = await siteBackend.client.mutation(propose, { ...proposalArgs, requestId: 'synthetic-swap-request-000001', quoteSnapshot: quote.quoteSnapshot, confirmed: true });
  await assert.rejects(siteBackend.client.action(accept, { token: 'wrong-renter', id: swapId, expectedDeltaPence: 0, confirmed: true }));
  await assert.rejects(siteBackend.client.action(accept, { token: 'synthetic-renter-token', id: swapId, expectedDeltaPence: 1, confirmed: true }));
  let zeroSwapResult;
  try { zeroSwapResult = await siteBackend.client.action(accept, { token: 'synthetic-renter-token', id: swapId, expectedDeltaPence: 0, confirmed: true }); }
  catch (error) {
    const siteState=await siteBackend.client.query(inspectSwap,{bookingId:swap.bookingId,swapId});
    const managerState=await managerBackend.client.query(inspect,{});
    const pendingAcquire=siteState.operations.find(row=>row.operation==="acquire");
    const managerDecision=pendingAcquire?await managerBackend.client.action(makeFunctionReference('cross_stock_fixture:debugAcquire'),{request:pendingAcquire.request}):null;
    console.error("Synthetic zero-price swap diagnostic",JSON.stringify({error:String(error),managerDecision,operations:siteState.operations,managerRequests:managerState.requests,managerClaims:managerState.claims.map(row=>({requestId:row.requestId,itemId:row.itemId,start:row.start,end:row.end,quantity:row.quantity})),managerReservations:managerState.reservations.map(row=>({id:row._id,orderId:row.hygglo_order_id,status:row.status,windows:row.site_item_windows}))}));
    throw error;
  }
  assert.equal(zeroSwapResult.applied,true);
  assert.equal((await siteBackend.client.action(accept, { token: 'synthetic-renter-token', id: swapId, expectedDeltaPence: 0, confirmed: true })).applied, true);
  const settled = await siteBackend.client.query(inspectSwap, { bookingId: swap.bookingId, swapId });
  assert.equal(settled.booking.lineItems[0].listingId, swap.newId); assert.equal(settled.swap.status, 'applied'); assert.ok(settled.receipt);
  assert.equal(settled.booking.activeItemSwapId,swapId);assert.ok(!settled.messages.some(message=>message.text.startsWith('Your equipment change is confirmed:')));
  const receipt = settled.receipt;
  const acquired = { result: { requestId: receipt.managerRequestId } };
  const booking = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), { bookingId: swap.bookingId });
  assert.equal(booking.stockApplicationReceipt.managerRequestId, receipt.managerRequestId);
  const wrongPhysical = { ...booking, physicalReservations: booking.physicalReservations.map(window => ({ ...window, rmv2ItemId: oldManagerId })) };
  await assert.rejects(managerBackend.client.action(convert, { booking: wrongPhysical }));
  const rejected = await managerBackend.client.query(inspect, {});
  assert.ok(rejected.claims.some(row => row.requestId === acquired.result.requestId));
  const rejectedBooking = rejected.reservations.find(row => row.hygglo_order_id === swap.bookingId);
  assert.equal(rejectedBooking.site_revision, 0);
  assert.equal(rejectedBooking.site_item_windows[0].item_id, oldManagerId);
  assert.equal(rejected.requests.find(row => row._id === acquired.result.requestId).state, 'execution_started');
  await managerBackend.client.action(convert, { booking });
  const reconciled = await managerBackend.client.query(inspect, {});
  assert.equal(reconciled.claims.find(row => row.requestId === acquired.result.requestId)?.holdsStock, false, 'Keep the converted claim as an audit receipt after its hold becomes the booking reservation.');
  assert.equal(reconciled.reservations.find(row => row.hygglo_order_id === swap.bookingId).site_item_windows[0].item_id, newManagerId);
  assert.equal(reconciled.requests.find(row => row._id === acquired.result.requestId).state, 'converted');
  assert.equal((await siteBackend.client.action(applySwap, { swapId })).already, true);
  let downgradeCase;
  if (testKey) {
    const Stripe = require('stripe'), stripe = testStripe = new Stripe(testKey);
    const payment = await stripe.paymentIntents.create({ amount: 1000, currency: 'gbp', payment_method: 'pm_card_visa', confirm: true, automatic_payment_methods: { enabled: true, allow_redirects: 'never' }, metadata: { fixture: 'synthetic_cross_stock_downgrade' } });
    testIntents.add(payment.id);
    assert.equal(payment.livemode, false); assert.equal(payment.status, 'succeeded');
    const downOld = await managerBackend.client.mutation(seed, {}), downNew = await managerBackend.client.mutation(seed, {});
    const down = await createSwap({ oldManagerId: downOld, newManagerId: downNew, newPrice: 6, paymentIntentId: payment.id, renterToken: 'synthetic-downgrade-token' });
    const downArgs = { token: 'synthetic-test-admin-only', bookingId: down.bookingId, lineIndex: 0, newListingId: down.newId };
    const downQuote = await siteBackend.client.query(preview, downArgs); assert.equal(downQuote.quote.deltaPence, -400);
    const downId = await siteBackend.client.mutation(propose, { ...downArgs, requestId: 'synthetic-downgrade-request-0001', quoteSnapshot: downQuote.quoteSnapshot, confirmed: true });
    const downAcceptance = { token: 'synthetic-downgrade-token', id: downId, expectedDeltaPence: -400, confirmed: true };
    assert.equal((await siteBackend.client.action(accept, downAcceptance)).applied, true);
    assert.equal((await siteBackend.client.action(accept, downAcceptance)).applied, true);
    const refunds = await stripe.refunds.list({ payment_intent: payment.id });
    assert.equal(refunds.data.length, 1); assert.equal(refunds.data[0].amount, 400); assert.equal(refunds.data[0].status, 'succeeded');
    const downState = await siteBackend.client.query(inspectSwap, { bookingId: down.bookingId, swapId: downId });
    assert.equal(downState.swap.status, 'applied'); assert.equal(downState.booking.lineItems[0].listingId, down.newId);
    downgradeCase = { bookingId: down.bookingId, swapId: downId, receipt: downState.receipt, managerItemId: downNew };
    console.log('PASS Stripe test-mode downgrade: one £4 refund despite retry and actual website settlement.');
  }
  const sessions = new Map(), payments = new Map(), syntheticRefunds = new Map();
  syntheticProvider = http.createServer(async (req, res) => {
    try {
      let payload = ''; for await (const chunk of req) { payload += chunk; if (payload.length > 32000) throw Error('Synthetic request too large.'); }
      let value;
      if (req.method === 'POST' && req.url === '/session') {
        const input = JSON.parse(payload), existing = [...sessions.values()].find(session => session.idempotency === input.options.idempotencyKey);
        if (existing) value = existing;
        else { const id = `cs_test_synthetic_${sessions.size + 1}`; value = { id, idempotency: input.options.idempotencyKey, url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', payment_status: 'unpaid', mode: 'payment', currency: 'gbp', amount_total: input.body.line_items[0].price_data.unit_amount, metadata: input.body.metadata }; sessions.set(id, value); }
      } else if (req.method === 'GET' && req.url.startsWith('/session/')) value = sessions.get(req.url.slice('/session/'.length));
      else if (req.method === 'GET' && req.url.startsWith('/payment/')) value = payments.get(req.url.slice('/payment/'.length));
      else if (req.method === 'GET' && req.url.startsWith('/refunds/')) value = [...syntheticRefunds.values()].filter(refund => refund.payment_intent === req.url.slice('/refunds/'.length));
      else if (req.method === 'GET' && req.url.startsWith('/refund/')) value = syntheticRefunds.get(req.url.slice('/refund/'.length));
      else if (req.method === 'POST' && req.url === '/refund') {
        const input = JSON.parse(payload), prior = [...syntheticRefunds.values()].find(refund => refund.idempotency === input.options.idempotencyKey);
        if (prior) value = prior;
        else { const id = `re_synthetic${syntheticRefunds.size + 1}`; value = { id, idempotency: input.options.idempotencyKey, payment_intent: input.body.payment_intent, amount: input.body.amount, currency: 'gbp', status: 'pending', metadata: input.body.metadata }; syntheticRefunds.set(id, value); }
      }
      if (!value) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value));
    } catch { res.writeHead(400); res.end(); }
  });
  await new Promise(resolve => syntheticProvider.listen(0, '127.0.0.1', resolve));
  const providerUrl = `http://127.0.0.1:${syntheticProvider.address().port}/`;
  if(!testKey)for (const [key, value] of [['STRIPE_SECRET_KEY', 'sk_test_synthetic_fixture'], ['SYNTHETIC_PAYMENT_SITE', providerUrl]]) await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  const upOld = await managerBackend.client.mutation(seed, {}), upNew = await managerBackend.client.mutation(seed, {});
  const up = await createSwap({ oldManagerId: upOld, newManagerId: upNew, newPrice: 15, renterToken: 'synthetic-upgrade-token' });
  const upArgs = { token: 'synthetic-test-admin-only', bookingId: up.bookingId, lineIndex: 0, newListingId: up.newId };
  const upQuote = await siteBackend.client.query(preview, upArgs); assert.equal(upQuote.quote.deltaPence, 500);
  const upId = await siteBackend.client.mutation(propose, { ...upArgs, requestId: 'synthetic-upgrade-request-00001', quoteSnapshot: upQuote.quoteSnapshot, confirmed: true });
  const upAcceptance = { token: 'synthetic-upgrade-token', id: upId, expectedDeltaPence: 500, confirmed: true };
  assert.ok((await siteBackend.client.action(accept, upAcceptance)).url);
  assert.ok((await siteBackend.client.action(accept, upAcceptance)).url);
  if(!testKey)assert.equal(sessions.size, 1);
  const beforePayment = await siteBackend.client.query(inspectSwap, { bookingId: up.bookingId, swapId: upId });
  assert.notEqual(beforePayment.booking.lineItems[0].listingId, up.newId);
  let session;
  if(testKey){
    session=await testStripe.checkout.sessions.retrieve(beforePayment.swap.sessionId);testSessions.add(session.id);
    assert.equal(session.livemode,false);assert.equal(session.status,'open');assert.equal(session.amount_total,500);
    session=await payTestCheckout(session.url,testStripe,session.id);assert.equal(session.payment_status,'paid');
    const intent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;if(intent)testIntents.add(intent);
  }else{
    session = sessions.get(beforePayment.swap.sessionId); assert.equal(session.status, 'open');
    const paymentId = 'pi_test_synthetic_1'; payments.set(paymentId, { id: paymentId, status: 'succeeded', currency: 'gbp', amount_received: 500, metadata: { itemSwapId: upId } });
    Object.assign(session, { status: 'complete', payment_status: 'paid', payment_intent: paymentId });
  }
  const finalize = makeFunctionReference('cross_stock_fixture:finalizeSwap');
  assert.equal((await siteBackend.client.action(finalize, { sessionId: session.id })).applied, true);
  assert.equal((await siteBackend.client.action(finalize, { sessionId: session.id })).applied, true);
  const upState = await siteBackend.client.query(inspectSwap, { bookingId: up.bookingId, swapId: upId });
  assert.equal(upState.booking.lineItems[0].listingId, up.newId); assert.equal(upState.swap.status, 'applied');
  const upReceipt = upState.receipt;
  let dropNextResponse = true, lastSyncResponse;
  syncProxy = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/dbcinema/booking-sync') { res.writeHead(404); res.end(); return; }
      let payload = ''; for await (const chunk of req) { payload += chunk; if (payload.length > 100000) throw Error('Synthetic sync request too large.'); }
      const upstream = await fetch(managerBackend.site.replace('/shared-stock', '/booking-sync'), { method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': req.headers['x-dbcinema-sync-token'] ?? '' }, body: payload });
      const response = await upstream.text();
      lastSyncResponse = { status: upstream.status, response };
      if (dropNextResponse) { dropNextResponse = false; res.destroy(); return; }
      res.writeHead(upstream.status, { 'content-type': 'application/json' }); res.end(response);
    } catch { res.writeHead(502); res.end(); }
  });
  await new Promise(resolve => syncProxy.listen(0, '127.0.0.1', resolve));
  for (const [key, value] of [['RMV2_WEBHOOK_URL', `http://127.0.0.1:${syncProxy.address().port}/dbcinema/booking-sync`], ['RMV2_WEBHOOK_SECRET', 'synthetic-sync-secret'], ['RMV2_OUTBOUND_ENABLED', 'true']]) await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  const deliver = makeFunctionReference('cross_stock_fixture:deliver'), expedite = makeFunctionReference('cross_stock_fixture:expedite');
  const waitForSyncFailure = async (bookingId, swapId, reason, upstreamStatus) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      const state = await siteBackend.client.query(inspectSwap, { bookingId, swapId });
      if (state.booking?.rmv2SyncError === reason && lastSyncResponse?.status === upstreamStatus) return state;
      if (state.booking?.rmv2SyncStatus === 'pending' && (state.booking.rmv2SyncLeaseUntil ?? 0) <= Date.now()) {
        await siteBackend.client.mutation(expedite, { bookingId });
        try { await siteBackend.client.action(deliver, { bookingId }); }
        catch (error) { if (!String(error.message).includes('not_due_or_claimed')) throw error; }
      }
      await sleep(100);
    }
    const state = await siteBackend.client.query(inspectSwap, { bookingId, swapId });
    throw Error(`Synthetic Rental Manager delivery did not record ${reason}: ${JSON.stringify({ status:state.booking?.rmv2SyncStatus, error:state.booking?.rmv2SyncError, upstream:lastSyncResponse?.status })}`);
  };
  const deliverLatest=async(bookingId,swapId)=>{
    for(let attempt=0;attempt<80;attempt++){
      const state=await siteBackend.client.query(inspectSwap,{bookingId,swapId}),booking=state.booking;
      if(booking.rmv2SyncStatus==='delivered'&&booking.rmv2DeliveredRevision===booking.rmv2Revision)return state;
      if(booking.rmv2SyncStatus==='pending'&&(booking.rmv2SyncLeaseUntil??0)<=Date.now()){
        try{await siteBackend.client.mutation(expedite,{bookingId});await siteBackend.client.action(deliver,{bookingId});}
        catch(error){if(!String(error.message).includes('Synthetic delivery is not available for retry'))throw error;}
      }
      await sleep(100);
    }
    throw Error('The latest synthetic Rental Manager revision was not delivered.');
  };
  dropNextResponse = false;
  const lateExternal = await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'), { itemId: upNew, date: swapDate });
  await waitForSyncFailure(up.bookingId, upId, 'http_500', 500);
  const conflictState = await managerBackend.client.query(inspect, {});
  assert.equal(conflictState.requests.find(row => row._id === upReceipt.managerRequestId).state, 'execution_started');
  assert.ok(conflictState.claims.some(row => row.requestId === upReceipt.managerRequestId));
  const conflictBooking = conflictState.reservations.find(row => row.hygglo_order_id === up.bookingId);
  assert.equal(conflictBooking.site_revision, 0);
  assert.equal(conflictBooking.site_item_windows[0].item_id, upOld);
  assert.ok(await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectRisk'), { bookingId: up.bookingId, revision: upState.booking.rmv2Revision }));
  console.log('PASS post-payment external conflict: manager rejects conversion, retains claim, and website alerts the team before retry.');
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'), { reservationId: lateExternal });
  dropNextResponse = true;
  await waitForSyncFailure(up.bookingId, upId, 'fetch_error', 200);
  assert.equal((await managerBackend.client.query(inspect, {})).requests.find(row => row._id === upReceipt.managerRequestId).state, 'converted');
  const lostAck = await siteBackend.client.query(inspectSwap, { bookingId: up.bookingId, swapId: upId });
  assert.equal(lostAck.receipt.deliveryState, 'pending');
  assert.equal(lostAck.booking.activeItemSwapId,upId);assert.ok(!lostAck.messages.some(message=>message.text.startsWith('Your equipment change is confirmed:')));
  await run(siteBackend.cli, ['env', 'set', 'RMV2_OUTBOUND_ENABLED', 'false'], { cwd: siteBackend.dir, env: siteBackend.env });
  const advanceRevision = makeFunctionReference('cross_stock_fixture:advanceRevision');
  await siteBackend.client.mutation(advanceRevision, { bookingId: up.bookingId });
  await sleep(1000);
  const advanced = await siteBackend.client.query(inspectSwap, { bookingId: up.bookingId, swapId: upId });
  assert.ok(advanced.booking.rmv2Revision > upReceipt.bookingRevision);
  await run(siteBackend.cli, ['env', 'set', 'RMV2_OUTBOUND_ENABLED', 'true'], { cwd: siteBackend.dir, env: siteBackend.env });
  await siteBackend.client.mutation(expedite, { bookingId: up.bookingId });
  const recoveredDelivery=await siteBackend.client.action(deliver,{bookingId:up.bookingId});assert.equal(recoveredDelivery.ok,true,JSON.stringify(recoveredDelivery));
  const deliveredState = await siteBackend.client.query(inspectSwap, { bookingId: up.bookingId, swapId: upId });
  assert.equal(deliveredState.receipt.deliveryState, 'acknowledged');
  assert.equal(deliveredState.booking.activeItemSwapId,undefined, `Acknowledged synthetic swap remains fenced: ${JSON.stringify({ booking: deliveredState.booking, receipt: deliveredState.receipt })}`);assert.equal(deliveredState.messages.filter(message=>message.text.startsWith('Your equipment change is confirmed:')).length,1);
  assert.equal(deliveredState.booking.rmv2SyncStatus, 'delivered');
  const remaining = [{ bookingId: swap.bookingId, swapId, receipt, managerItemId: newManagerId }, ...(downgradeCase ? [downgradeCase] : [])];
  for (const entry of remaining) {
    dropNextResponse = true;
    await waitForSyncFailure(entry.bookingId, entry.swapId, 'fetch_error', 200);
    const afterLoss = await managerBackend.client.query(inspect, {});
    assert.equal(afterLoss.requests.find(row => row._id === entry.receipt.managerRequestId).state, 'converted');
    assert.equal(afterLoss.reservations.find(row => row.hygglo_order_id === entry.bookingId).site_item_windows[0].item_id, entry.managerItemId);
    assert.equal((await siteBackend.client.query(inspectSwap, { bookingId: entry.bookingId, swapId: entry.swapId })).receipt.deliveryState, 'pending');
    await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:reorderStoredReceipt'),{id:entry.receipt.managerRequestId});
    await siteBackend.client.mutation(expedite, { bookingId: entry.bookingId });
    const reorderedReceiptDelivery = await siteBackend.client.action(deliver, { bookingId: entry.bookingId });
    assert.equal(reorderedReceiptDelivery.ok, true, `reordered converted receipt delivery failed: ${JSON.stringify(reorderedReceiptDelivery)}; manager: ${JSON.stringify(lastSyncResponse)}`);
    assert.equal((await siteBackend.client.query(inspectSwap, { bookingId: entry.bookingId, swapId: entry.swapId })).receipt.deliveryState, 'acknowledged');
  }
  const concurrentConflict=await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'),{itemId:newManagerId,date:swapDate});
  const concurrentExtension=makeFunctionReference('cross_stock_fixture:setSyntheticConcurrentExtension');
  await siteBackend.client.mutation(concurrentExtension,{bookingId:swap.bookingId,enabled:true});
  const concurrentAudit=await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:auditStock'),{});
  const concurrentReceipt=await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectStockAudit'),{id:concurrentAudit});
  assert.equal(concurrentReceipt.receipt.stockRisk,true);assert.ok(concurrentReceipt.receipt.auditDueAt>Date.now());
  const stockConflicts=makeFunctionReference('swapStockAudit:conflicts'),stockRecheck=makeFunctionReference('swapStockAudit:recheck');
  await assert.rejects(siteBackend.client.query(stockConflicts,{token:'not-admin',bookingId:swap.bookingId}),/unauthorized/);
  await assert.rejects(siteBackend.client.action(stockRecheck,{token:'not-admin',bookingId:swap.bookingId,id:concurrentAudit}),/unauthorized/);
  await assert.rejects(siteBackend.client.action(stockRecheck,{token:'synthetic-test-admin-only',bookingId:up.bookingId,id:concurrentAudit}),/no longer available/);
  assert.equal((await siteBackend.client.query(stockConflicts,{token:'synthetic-test-admin-only',bookingId:swap.bookingId})).length,1);
  assert.equal((await siteBackend.client.action(stockRecheck,{token:'synthetic-test-admin-only',bookingId:swap.bookingId,id:concurrentAudit})).status,'review');
  await run(siteBackend.cli,['env','set','SYNTHETIC_STOCK_SITE','http://127.0.0.1:1/dbcinema/shared-stock'],{cwd:siteBackend.dir,env:siteBackend.env});
  assert.equal((await siteBackend.client.action(stockRecheck,{token:'synthetic-test-admin-only',bookingId:swap.bookingId,id:concurrentAudit})).status,'review');
  assert.equal((await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectStockAudit'),{id:concurrentAudit})).receipt.stockRisk,true);
  await run(siteBackend.cli,['env','set','SYNTHETIC_STOCK_SITE',managerBackend.site],{cwd:siteBackend.dir,env:siteBackend.env});
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:swap.bookingId,swapId})).booking.activeItemSwapId,undefined,'An existing operation must not be overwritten');
  await siteBackend.client.mutation(concurrentExtension,{bookingId:swap.bookingId,enabled:false});
  await assert.rejects(siteBackend.client.mutation(makeFunctionReference('bookings:adminSetStatus'),{token:'synthetic-test-admin-only',bookingId:swap.bookingId,status:'active'}),/previous equipment change needs stock reconciliation/);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'),{reservationId:concurrentConflict});
  assert.equal((await siteBackend.client.action(stockRecheck,{token:'synthetic-test-admin-only',bookingId:swap.bookingId,id:concurrentAudit})).status,'clear');
  assert.equal((await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectStockAudit'),{id:concurrentAudit})).receipt.stockRisk,false);
  assert.equal((await siteBackend.client.query(stockConflicts,{token:'synthetic-test-admin-only',bookingId:swap.bookingId})).length,0);
  console.log('PASS concurrent rental operation: external conflict remains fenced until a fresh clear stock check.');
  const postConfirmConflict=await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'),{itemId:newManagerId,date:swapDate});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:auditStock'),{});
  const fencedConfirmed=await siteBackend.client.query(inspectSwap,{bookingId:swap.bookingId,swapId});
  assert.equal(fencedConfirmed.booking.activeItemSwapId,swapId);
  await assert.rejects(siteBackend.client.mutation(makeFunctionReference('bookings:adminSetStatus'),{token:'synthetic-test-admin-only',bookingId:swap.bookingId,status:'active'}),/previous equipment change needs stock reconciliation/);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'),{reservationId:postConfirmConflict});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:auditStock'),{});
  const recoveredConfirmed=await siteBackend.client.query(inspectSwap,{bookingId:swap.bookingId,swapId});
  assert.equal(recoveredConfirmed.booking.activeItemSwapId,undefined);assert.equal(recoveredConfirmed.messages.filter(message=>message.text.startsWith('Your equipment change is confirmed:')).length,1);
  console.log('PASS conflict after confirmation: handover blocked until a fresh clear stock check, without duplicate confirmation.');
  const conflicting = { operation: 'acquire', args: { requestId: 'after-conversion-000001', items: [{ itemId: newManagerId, start: swap.start, returnAt: swap.returnAt, quantity: 1 }] } };
  assert.equal((await call(conflicting)).status, 'capacity_conflict');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  for(const raceKind of ['owner-changed','stock-risk']){
    const raceOld=await managerBackend.client.mutation(seed,{}),raceNew=await managerBackend.client.mutation(seed,{}),raceToken=`synthetic-ack-${raceKind}`;
    const raceBooking=await createSwap({oldManagerId:raceOld,newManagerId:raceNew,renterToken:raceToken});
    const raceArgs={token:'synthetic-test-admin-only',bookingId:raceBooking.bookingId,lineIndex:0,newListingId:raceBooking.newId};
    await assert.rejects(siteBackend.client.query(preview,raceArgs),/temporarily unavailable/,'New proposals must stop while Rental Manager sync is paused.');
    await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
    const raceQuote=await siteBackend.client.query(preview,raceArgs);
    const raceId=await siteBackend.client.mutation(propose,{...raceArgs,requestId:`synthetic-ack-${raceKind}-request`,quoteSnapshot:raceQuote.quoteSnapshot,confirmed:true});
    assert.equal((await siteBackend.client.action(accept,{token:raceToken,id:raceId,expectedDeltaPence:0,confirmed:true})).applied,true);
    await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
    if(raceKind==='owner-changed')await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:changeSyntheticOwner'),{bookingId:raceBooking.bookingId});
    else await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:markSyntheticReceiptRisk'),{swapId:raceId});
    await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
    await siteBackend.client.mutation(expedite,{bookingId:raceBooking.bookingId});assert.equal((await siteBackend.client.action(deliver,{bookingId:raceBooking.bookingId})).ok,true);
    const raceResult=await siteBackend.client.query(inspectSwap,{bookingId:raceBooking.bookingId,swapId:raceId});
    assert.equal(raceResult.receipt.deliveryState,'acknowledged');assert.equal(raceResult.booking.activeItemSwapId,raceId);
    assert.ok(!raceResult.messages.some(message=>message.text.startsWith('Your equipment change is confirmed:')));
    assert.ok(await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectAckReview'),{swapId:raceId}));
    await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  }
  console.log('PASS acknowledgement races: changed owner or recorded stock risk keeps the rental fenced and sends no false confirmation.');
  const revokeOld=await managerBackend.client.mutation(seed,{}),revokeNew=await managerBackend.client.mutation(seed,{});
  const revoke=await createSwap({oldManagerId:revokeOld,newManagerId:revokeNew,renterToken:'synthetic-ack-revoke-token'});
  const revokeArgs={token:'synthetic-test-admin-only',bookingId:revoke.bookingId,lineIndex:0,newListingId:revoke.newId};
  await assert.rejects(siteBackend.client.query(preview,revokeArgs),/temporarily unavailable/,'New proposals must remain unavailable while RM sync is paused.');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  const revokeQuote=await siteBackend.client.query(preview,revokeArgs);
  const revokeId=await siteBackend.client.mutation(propose,{...revokeArgs,requestId:'synthetic-ack-revoke-request',quoteSnapshot:revokeQuote.quoteSnapshot,confirmed:true});
  assert.equal((await siteBackend.client.action(accept,{token:'synthetic-ack-revoke-token',id:revokeId,expectedDeltaPence:0,confirmed:true})).applied,true);
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(expedite,{bookingId:revoke.bookingId});dropNextResponse=true;
  assert.equal((await siteBackend.client.action(deliver,{bookingId:revoke.bookingId})).reason,'fetch_error');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:revokeVerification'),{bookingId:revoke.bookingId});
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(expedite,{bookingId:revoke.bookingId});
  const revokedDelivery=await siteBackend.client.action(deliver,{bookingId:revoke.bookingId});assert.equal(revokedDelivery.ok,true,JSON.stringify(revokedDelivery));
  const revokeOutcome=await siteBackend.client.query(inspectSwap,{bookingId:revoke.bookingId,swapId:revokeId});
  assert.equal(revokeOutcome.receipt.deliveryState,'pending');assert.equal(revokeOutcome.booking.status,'pending_verification');assert.equal(revokeOutcome.booking.activeItemSwapId,revokeId);
  assert.equal((await managerBackend.client.query(inspect,{})).reservations.find(row=>row.hygglo_order_id===revoke.bookingId).status,'pending_review');
  assert.ok(!revokeOutcome.messages.some(message=>message.text.startsWith('Your equipment change is confirmed:')));
  assert.ok(await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectAckReview'),{swapId:revokeId}));
  const customerRevoke=await siteBackend.client.query(makeFunctionReference('rentalSwapState:customerProposal'),{token:'synthetic-ack-revoke-token',bookingId:revoke.bookingId,id:revokeId});assert.equal(customerRevoke.stockPending,true);
  console.log('PASS verification revocation after stock conversion: acknowledgement retained, booking fenced, no false renter confirmation.');
  const reverifyConflict=await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'),{itemId:revokeNew,date:swapDate});
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:restoreVerification'),{bookingId:revoke.bookingId});
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(expedite,{bookingId:revoke.bookingId});
  assert.equal((await siteBackend.client.action(deliver,{bookingId:revoke.bookingId})).reason,'http_500');
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:revoke.bookingId,swapId:revokeId})).booking.activeItemSwapId,revokeId);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'),{reservationId:reverifyConflict});
  await siteBackend.client.mutation(expedite,{bookingId:revoke.bookingId});
  assert.equal((await siteBackend.client.action(deliver,{bookingId:revoke.bookingId})).ok,true);
  const verifiedOutcome=await siteBackend.client.query(inspectSwap,{bookingId:revoke.bookingId,swapId:revokeId});
  assert.equal(verifiedOutcome.booking.activeItemSwapId,undefined);assert.equal(verifiedOutcome.receipt.deliveryState,'acknowledged');
  assert.equal(verifiedOutcome.messages.filter(message=>message.text.startsWith('Your equipment change is confirmed:')).length,1);
  console.log('PASS restored verification: external conflict blocks replay until stock is genuinely clear.');
  for (const [key, value] of [['STRIPE_SECRET_KEY', 'sk_test_synthetic_fixture'], ['SYNTHETIC_PAYMENT_SITE', providerUrl], ['RMV2_OUTBOUND_ENABLED', 'true']]) await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  const pendingPaymentId='pi_synthetic_pending';
  payments.set(pendingPaymentId,{id:pendingPaymentId,status:'succeeded',currency:'gbp',amount_received:1000,metadata:{}});
  const pendingOld=await managerBackend.client.mutation(seed, {}),pendingNew=await managerBackend.client.mutation(seed, {});
  const pending=await createSwap({oldManagerId:pendingOld,newManagerId:pendingNew,newPrice:6,paymentIntentId:pendingPaymentId,renterToken:'synthetic-pending-refund-token'});
  const pendingArgs={token:'synthetic-test-admin-only',bookingId:pending.bookingId,lineIndex:0,newListingId:pending.newId};
  const pendingQuote=await siteBackend.client.query(preview,pendingArgs);
  const pendingId=await siteBackend.client.mutation(propose,{...pendingArgs,requestId:'synthetic-pending-refund-request',quoteSnapshot:pendingQuote.quoteSnapshot,confirmed:true});
  const pendingAccept={token:'synthetic-pending-refund-token',id:pendingId,expectedDeltaPence:-400,confirmed:true};
  assert.equal((await siteBackend.client.action(accept,pendingAccept)).status,'pending');
  const waitingRefund=await siteBackend.client.query(inspectSwap,{bookingId:pending.bookingId,swapId:pendingId});
  assert.equal(waitingRefund.swap.stockAppliedAt,undefined,'A pending refund cannot apply the cheaper equipment or price change early');
  assert.equal(waitingRefund.swap.status,'refund_pending');assert.equal(waitingRefund.booking.activeItemSwapId,pendingId);assert.notEqual(waitingRefund.booking.lineItems[0].listingId,pending.newId);assert.equal(syntheticRefunds.size,1);
  [...syntheticRefunds.values()][0].status='succeeded';
  await run(siteBackend.cli,['env','set','SYNTHETIC_STOCK_SITE','http://127.0.0.1:1/dbcinema/shared-stock'],{cwd:siteBackend.dir,env:siteBackend.env});
  await assert.rejects(siteBackend.client.action(accept,pendingAccept));
  const outage=await siteBackend.client.query(inspectSwap,{bookingId:pending.bookingId,swapId:pendingId});assert.equal(outage.swap.stockAppliedAt,undefined);assert.notEqual(outage.booking.lineItems[0].listingId,pending.newId);assert.equal(outage.booking.activeItemSwapId,pendingId);
  await run(siteBackend.cli,['env','set','SYNTHETIC_STOCK_SITE',managerBackend.site],{cwd:siteBackend.dir,env:siteBackend.env});
  assert.equal((await siteBackend.client.action(accept,pendingAccept)).applied,true);
  assert.equal((await siteBackend.client.action(accept,pendingAccept)).applied,true);
  assert.equal(syntheticRefunds.size,1);
  const staged=await siteBackend.client.query(inspectSwap,{bookingId:pending.bookingId,swapId:pendingId});
  assert.equal(staged.swap.status,'applied');assert.ok(staged.swap.stockAppliedAt);assert.equal(staged.booking.lineItems[0].listingId,pending.newId);assert.equal(staged.booking.activeItemSwapId,pendingId);
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(expedite,{bookingId:pending.bookingId});
  assert.equal((await siteBackend.client.action(deliver,{bookingId:pending.bookingId})).ok,true);
  assert.equal((await managerBackend.client.query(inspect, {})).requests.find(row=>row._id===staged.receipt.managerRequestId).state,'converted');
  const postConversionConflict=await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'),{itemId:pendingNew,date:swapDate});
  const firstAuditId=await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId:pendingId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:auditStock'),{});
  assert.ok((await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectStockAudit'),{id:firstAuditId})).alert);
  const conflictRefund=await siteBackend.client.query(inspectSwap,{bookingId:pending.bookingId,swapId:pendingId});
  assert.equal(conflictRefund.booking.activeItemSwapId,pendingId);assert.ok(conflictRefund.messages.some(message=>message.text.includes('We are checking availability for your equipment change.')));
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'),{reservationId:postConversionConflict});
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:pending.bookingId,swapId:pendingId})).swap.status,'applied');
  const auditId=await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId:pendingId});
  const laterConflict=await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'),{itemId:pendingNew,date:swapDate});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:auditStock'),{});
  const audit=await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectStockAudit'),{id:auditId});
  assert.ok(audit.alert);assert.ok(audit.receipt.auditDueAt>Date.now());
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:pending.bookingId,swapId:pendingId})).swap.status,'applied');
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'),{reservationId:laterConflict});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:setSyntheticRestriction'),{accountId:conflictRefund.booking.accountId,blocked:true});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId:pendingId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:auditStock'),{});
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:pending.bookingId,swapId:pendingId})).booking.activeItemSwapId,pendingId);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:setSyntheticRestriction'),{accountId:conflictRefund.booking.accountId,blocked:false});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId:pendingId});
  const identityToken='synthetic-audit-identity',identityRequest=await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:claimStockAudit'),{id:auditId,token:identityToken});assert.ok(identityRequest);
  const identityResult=await call(identityRequest);assert.equal(identityResult.status,'confirmed');assert.equal(identityResult.result.stockRisk,false);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:setSyntheticAuditFingerprint'),{id:auditId,fingerprint:'synthetic-changed-fingerprint'});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:recordStockAudit'),{id:auditId,token:identityToken,result:identityResult});
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:pending.bookingId,swapId:pendingId})).booking.activeItemSwapId,pendingId);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:setSyntheticAuditFingerprint'),{id:auditId,fingerprint:identityRequest.args.fingerprint});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId:pendingId});
  const auditToken='synthetic-racing-audit',auditRequest=await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:claimStockAudit'),{id:auditId,token:auditToken});assert.ok(auditRequest);
  const auditResult=await call(auditRequest);assert.equal(auditResult.status,'confirmed');assert.equal(auditResult.result.stockRisk,false);
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:revokeVerification'),{bookingId:pending.bookingId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:recordStockAudit'),{id:auditId,token:auditToken,result:auditResult});
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:pending.bookingId,swapId:pendingId})).booking.activeItemSwapId,pendingId);
  assert.ok(await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectAuditChange'),{id:auditId}));
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(expedite,{bookingId:pending.bookingId});assert.equal((await siteBackend.client.action(deliver,{bookingId:pending.bookingId})).ok,true);
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:restoreVerification'),{bookingId:pending.bookingId});
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(expedite,{bookingId:pending.bookingId});assert.equal((await siteBackend.client.action(deliver,{bookingId:pending.bookingId})).ok,true);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId:pendingId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:auditStock'),{});
  const recoveredStock=await siteBackend.client.query(inspectSwap,{bookingId:pending.bookingId,swapId:pendingId});
  assert.equal(recoveredStock.booking.activeItemSwapId,undefined);assert.equal(recoveredStock.messages.filter(message=>message.text.startsWith('Your equipment change is confirmed:')).length,1);
  console.log('PASS later external booking: scheduled converted-swap audit alerts without modifying the settled rental.');
  console.log('PASS pending simulated refund during manager outage: original refund completes once, with stock fenced and team alerted.');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  const refundRevokeOld=await managerBackend.client.mutation(seed,{}),refundRevokeNew=await managerBackend.client.mutation(seed,{}),refundRevokePayment='pi_refundrevoke1';
  payments.set(refundRevokePayment,{id:refundRevokePayment,status:'succeeded',currency:'gbp',amount_received:1000,metadata:{}});
  const refundRevoke=await createSwap({oldManagerId:refundRevokeOld,newManagerId:refundRevokeNew,newPrice:6,paymentIntentId:refundRevokePayment,renterToken:'synthetic-refund-revoke-token'});
  const refundRevokeArgs={token:'synthetic-test-admin-only',bookingId:refundRevoke.bookingId,lineIndex:0,newListingId:refundRevoke.newId};
  await assert.rejects(siteBackend.client.query(preview,refundRevokeArgs),/temporarily unavailable/,'A refund change cannot be quoted while RM sync is paused.');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  const refundRevokeQuote=await siteBackend.client.query(preview,refundRevokeArgs);
  const refundRevokeId=await siteBackend.client.mutation(propose,{...refundRevokeArgs,requestId:'synthetic-refund-revoke-request',quoteSnapshot:refundRevokeQuote.quoteSnapshot,confirmed:true});
  const refundRevokeAccept={token:'synthetic-refund-revoke-token',id:refundRevokeId,expectedDeltaPence:-400,confirmed:true};
  assert.equal((await siteBackend.client.action(accept,refundRevokeAccept)).status,'pending');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(expedite,{bookingId:refundRevoke.bookingId});const refundRevokeDelivery=await siteBackend.client.action(deliver,{bookingId:refundRevoke.bookingId});assert.equal(refundRevokeDelivery.ok,true,`refund-revoke booking delivery failed: ${JSON.stringify(refundRevokeDelivery)}; manager: ${JSON.stringify(lastSyncResponse)}`);
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:revokeVerification'),{bookingId:refundRevoke.bookingId});
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(expedite,{bookingId:refundRevoke.bookingId});assert.equal((await siteBackend.client.action(deliver,{bookingId:refundRevoke.bookingId})).ok,true);
  const revokedRefund=[...syntheticRefunds.values()].find(row=>row.payment_intent===refundRevokePayment);assert.ok(revokedRefund);revokedRefund.status='succeeded';
  await assert.rejects(siteBackend.client.action(accept,refundRevokeAccept));
  const revokedRefundState=await siteBackend.client.query(inspectSwap,{bookingId:refundRevoke.bookingId,swapId:refundRevokeId});
  assert.equal(revokedRefundState.booking.status,'pending_verification');assert.equal(revokedRefundState.booking.activeItemSwapId,refundRevokeId);assert.equal(revokedRefundState.swap.stockAppliedAt,undefined);assert.notEqual(revokedRefundState.booking.lineItems[0].listingId,refundRevoke.newId);
  assert.equal([...syntheticRefunds.values()].filter(row=>row.payment_intent===refundRevokePayment).length,1);
  console.log('PASS verification revocation: a completed refund cannot apply equipment or unlock the unverified rental.');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:restoreVerification'),{bookingId:refundRevoke.bookingId});
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  const restoredConflict=await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'),{itemId:refundRevokeNew,date:swapDate});
  await siteBackend.client.mutation(expedite,{bookingId:refundRevoke.bookingId});
  await siteBackend.client.action(deliver,{bookingId:refundRevoke.bookingId});
  assert.equal(lastSyncResponse.status,200);
  assert.equal(JSON.parse(lastSyncResponse.response).outcome,'applied','A metadata-only sync of the still-booked original kit may proceed while the proposed replacement remains uncommitted');
  const deferredConflict=await siteBackend.client.query(inspectSwap,{bookingId:refundRevoke.bookingId,swapId:refundRevokeId});
  assert.equal(deferredConflict.booking.rmv2SyncStatus,'delivered');assert.equal(deferredConflict.booking.rmv2DeliveredRevision,deferredConflict.booking.rmv2Revision);
  assert.notEqual(deferredConflict.booking.lineItems[0].listingId,refundRevoke.newId);
  await assert.rejects(siteBackend.client.action(accept,refundRevokeAccept));
  const conflictPending=await siteBackend.client.query(inspectSwap,{bookingId:refundRevoke.bookingId,swapId:refundRevokeId});
  assert.equal(conflictPending.booking.activeItemSwapId,refundRevokeId);assert.notEqual(conflictPending.booking.lineItems[0].listingId,refundRevoke.newId);assert.equal([...syntheticRefunds.values()].filter(row=>row.payment_intent===refundRevokePayment).length,1);
  assert.ok(!conflictPending.messages.some(message=>message.text.startsWith('Your equipment change is confirmed:')));
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'),{reservationId:restoredConflict});
  assert.equal((await siteBackend.client.action(accept,refundRevokeAccept)).applied,true);
  assert.equal((await siteBackend.client.action(accept,refundRevokeAccept)).applied,true);
  await deliverLatest(refundRevoke.bookingId,refundRevokeId);
  const changedRefund=await siteBackend.client.query(inspectSwap,{bookingId:refundRevoke.bookingId,swapId:refundRevokeId});assert.equal(changedRefund.booking.lineItems[0].listingId,refundRevoke.newId);assert.equal(changedRefund.booking.activeItemSwapId,undefined);assert.equal(changedRefund.messages.filter(message=>message.text.startsWith('Your equipment change is confirmed:')).length,1);
  const postRefundConflict=await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'),{itemId:refundRevokeNew,date:swapDate});
  const refundAudit=await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId:refundRevokeId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:auditStock'),{});
  assert.ok((await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectStockAudit'),{id:refundAudit})).alert);
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:refundRevoke.bookingId,swapId:refundRevokeId})).booking.activeItemSwapId,refundRevokeId);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'),{reservationId:postRefundConflict});
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:setSyntheticReservationQty'),{bookingId:refundRevoke.bookingId,qty:2});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId:refundRevokeId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:auditStock'),{});
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:refundRevoke.bookingId,swapId:refundRevokeId})).booking.activeItemSwapId,refundRevokeId);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:setSyntheticReservationQty'),{bookingId:refundRevoke.bookingId,qty:1});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expediteStockAudit'),{swapId:refundRevokeId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:auditStock'),{});
  const restoredRefund=await siteBackend.client.query(inspectSwap,{bookingId:refundRevoke.bookingId,swapId:refundRevokeId});
  assert.equal(restoredRefund.booking.activeItemSwapId,undefined);assert.equal(restoredRefund.messages.filter(message=>message.text.startsWith('Your equipment change is confirmed:')).length,1);
  console.log('PASS reverified refunded swap: newer synchronized revision recovers only after matching stock is clear.');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  const compOld=await managerBackend.client.mutation(seed,{}),compNew=await managerBackend.client.mutation(seed,{});
  const comp=await createSwap({oldManagerId:compOld,newManagerId:compNew,newPrice:15,renterToken:'synthetic-compensation-token'});
  const compArgs={token:'synthetic-test-admin-only',bookingId:comp.bookingId,lineIndex:0,newListingId:comp.newId};
  await assert.rejects(siteBackend.client.query(preview,compArgs),/temporarily unavailable/,'Compensating changes cannot start while RM sync is paused.');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  const compQuote=await siteBackend.client.query(preview,compArgs);
  const compId=await siteBackend.client.mutation(propose,{...compArgs,requestId:'synthetic-compensation-request-001',quoteSnapshot:compQuote.quoteSnapshot,confirmed:true});
  await siteBackend.client.action(accept,{token:'synthetic-compensation-token',id:compId,expectedDeltaPence:500,confirmed:true});
  const compBefore=await siteBackend.client.query(inspectSwap,{bookingId:comp.bookingId,swapId:compId}),compSession=sessions.get(compBefore.swap.sessionId),compPaymentId='pi_compensation1';
  payments.set(compPaymentId,{id:compPaymentId,status:'succeeded',currency:'gbp',amount_received:500,metadata:{itemSwapId:compId}});
  Object.assign(compSession,{status:'complete',payment_status:'paid',payment_intent:compPaymentId});
  const compConflict=await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'),{itemId:compNew,date:swapDate});
  const autoCompensation=await siteBackend.client.action(finalize,{sessionId:compSession.id});
  assert.equal(autoCompensation.status,'pending');
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:comp.bookingId,swapId:compId})).booking.activeItemSwapId,compId);
  assert.notEqual((await siteBackend.client.query(inspectSwap,{bookingId:comp.bookingId,swapId:compId})).booking.lineItems[0].listingId,comp.newId);
  const compRefund=[...syntheticRefunds.values()].find(row=>row.payment_intent===compPaymentId);assert.ok(compRefund);compRefund.status='succeeded';
  assert.equal((await siteBackend.client.action(finalize,{sessionId:compSession.id})).refunded,true);
  assert.equal([...syntheticRefunds.values()].filter(row=>row.payment_intent===compPaymentId).length,1);
  const inspectRelease=makeFunctionReference('cross_stock_fixture:inspectCompensatedRelease'),recoverRelease=makeFunctionReference('cross_stock_fixture:recoverCompensatedRelease');
  const releaseJob=await siteBackend.client.query(inspectRelease,{swapId:compId});assert.ok(releaseJob);
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:comp.bookingId,swapId:compId})).booking.activeItemSwapId,compId);
  assert.equal((await siteBackend.client.action(recoverRelease,{id:releaseJob._id})).status,'waiting_for_sync');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(expedite,{bookingId:comp.bookingId});
  assert.equal((await siteBackend.client.action(deliver,{bookingId:comp.bookingId})).ok,true);
  await run(siteBackend.cli,['env','set','SYNTHETIC_LOSE_COMPENSATED_RESPONSE','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  const lostReleaseResponse=await siteBackend.client.action(recoverRelease,{id:releaseJob._id});
  if(lostReleaseResponse.status!=='unknown')console.error('Compensated release recovery detail',JSON.stringify(await siteBackend.client.query(inspectRelease,{swapId:compId})));
  assert.equal(lostReleaseResponse.status,'unknown');
  const frozenJob=await siteBackend.client.query(inspectRelease,{swapId:compId});
  assert.equal((await managerBackend.client.query(inspect,{})).requests.find(row=>row._id===frozenJob.request.args.id).state,'compensated_released');
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:comp.bookingId,swapId:compId})).booking.activeItemSwapId,compId);
  await run(siteBackend.cli,['env','set','SYNTHETIC_LOSE_COMPENSATED_RESPONSE','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:revokeVerification'),{bookingId:comp.bookingId});
  assert.equal((await siteBackend.client.action(recoverRelease,{id:releaseJob._id})).status,'review');
  assert.equal((await siteBackend.client.query(inspectRelease,{swapId:compId})).receipt,undefined);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedUnscheduledReviews'),{swapId:compId});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:reconcileStock'),{});
  const confirmedReview=await siteBackend.client.query(inspectRelease,{swapId:compId});
  assert.equal(confirmedReview.state,'review');assert.equal(confirmedReview.receipt.state,'compensated_released');
  assert.equal((await siteBackend.client.query(inspectSwap,{bookingId:comp.bookingId,swapId:compId})).booking.activeItemSwapId,compId);
  assert.ok(await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectStockReview'),{id:releaseJob._id}));
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'),{reservationId:compConflict});
  console.log('PASS compensated swap: lost response and verification revocation reconciled read-only without unlocking rental.');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  const raceOld=await managerBackend.client.mutation(seed,{}),raceNew=await managerBackend.client.mutation(seed,{});
  const revoked=await createSwap({oldManagerId:raceOld,newManagerId:raceNew,newPrice:15,renterToken:'synthetic-revocation-token'});
  const revokedArgs={token:'synthetic-test-admin-only',bookingId:revoked.bookingId,lineIndex:0,newListingId:revoked.newId};
  await assert.rejects(siteBackend.client.query(preview,revokedArgs),/temporarily unavailable/,'A payment-backed change cannot be proposed while RM sync is paused.');
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  const revokedQuote=await siteBackend.client.query(preview,revokedArgs);
  const revokedId=await siteBackend.client.mutation(propose,{...revokedArgs,requestId:'synthetic-revocation-request-001',quoteSnapshot:revokedQuote.quoteSnapshot,confirmed:true});
  await siteBackend.client.action(accept,{token:'synthetic-revocation-token',id:revokedId,expectedDeltaPence:500,confirmed:true});
  const revokedBefore=await siteBackend.client.query(inspectSwap,{bookingId:revoked.bookingId,swapId:revokedId}),revokedSession=sessions.get(revokedBefore.swap.sessionId),revokedPayment='pi_revocation1';
  payments.set(revokedPayment,{id:revokedPayment,status:'succeeded',currency:'gbp',amount_received:500,metadata:{itemSwapId:revokedId}});
  Object.assign(revokedSession,{status:'complete',payment_status:'paid',payment_intent:revokedPayment});
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'),{itemId:raceNew,date:swapDate});
  assert.equal((await siteBackend.client.action(finalize,{sessionId:revokedSession.id})).status,'pending');
  const compRevokedRefund=[...syntheticRefunds.values()].find(row=>row.payment_intent===revokedPayment);assert.ok(compRevokedRefund);compRevokedRefund.status='succeeded';
  assert.equal((await siteBackend.client.action(finalize,{sessionId:revokedSession.id})).refunded,true);
  assert.equal([...syntheticRefunds.values()].filter(row=>row.payment_intent===revokedPayment).length,1);
  await run(siteBackend.cli,['env','set','RMV2_OUTBOUND_ENABLED','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.mutation(expedite,{bookingId:revoked.bookingId});
  assert.equal((await siteBackend.client.action(deliver,{bookingId:revoked.bookingId})).ok,true);
  const revokedJob=await siteBackend.client.query(inspectRelease,{swapId:revokedId}),token='synthetic-release-lease';
  const lease=await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:leaseCompensatedRelease'),{id:revokedJob._id,token});
  assert.equal(lease.status,'leased');
  const result=await call(lease.request);assert.equal(result.status,'confirmed');
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:revokeVerification'),{bookingId:revoked.bookingId});
  assert.equal(await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:recordCompensatedRelease'),{id:revokedJob._id,token,request:lease.request,receipt:result.result}),'review');
  const reviewed=await siteBackend.client.query(inspectRelease,{swapId:revokedId}),revokedState=await siteBackend.client.query(inspectSwap,{bookingId:revoked.bookingId,swapId:revokedId});
  assert.equal(reviewed.state,'review');assert.equal(reviewed.receipt.state,'compensated_released');
  assert.equal(revokedState.booking.status,'pending_verification');assert.equal(revokedState.booking.activeItemSwapId,revokedId);
  const reviewAlert=await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectStockReview'),{id:revokedJob._id});
  assert.match(reviewAlert.body,/manager released/i);
  assert.equal((await siteBackend.client.action(recoverRelease,{id:revokedJob._id})).status,'review');
  console.log('PASS verification revocation during manager release: confirmed receipt retained, booking fenced, and team alerted.');
  const backfill=await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedAuditBackfill'),{swapId:pendingId});
  const runBackfill=makeFunctionReference('cross_stock_fixture:runAuditBackfill'),inspectBackfill=makeFunctionReference('cross_stock_fixture:inspectAuditBackfill');
  await run(siteBackend.cli,['env','set','SHARED_STOCK_BRIDGE_EXPERIMENTAL','false'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.action(runBackfill,{});
  assert.equal((await siteBackend.client.query(inspectBackfill,backfill)).state,null);
  await run(siteBackend.cli,['env','set','SHARED_STOCK_BRIDGE_EXPERIMENTAL','true'],{cwd:siteBackend.dir,env:siteBackend.env});
  await siteBackend.client.action(runBackfill,{});
  let audited=await siteBackend.client.query(inspectBackfill,backfill);
  assert.equal(audited.state.complete,false);assert.ok(audited.rows.some(row=>row.auditInitializedAt===undefined));
  for(let count=0;count<4&&!audited.state.complete;count++){await siteBackend.client.action(runBackfill,{});audited=await siteBackend.client.query(inspectBackfill,backfill);}
  assert.equal(audited.state.complete,true);assert.ok(audited.rows.every(row=>row.auditInitializedAt&&row.auditDueAt));
  assert.equal(audited.settled.auditInitializedAt,1);assert.equal(audited.settled.auditDueAt,undefined);
  await siteBackend.client.action(runBackfill,{});
  assert.equal((await siteBackend.client.query(inspectBackfill,backfill)).state.complete,true);
  console.log('PASS historical audit backfill: gated, paginated, resumable and already-reviewed records remain untouched.');
  const pendingItem = await managerBackend.client.mutation(seed, {});
  const transitionBookingId = 'synthetic-paid-pending-transition';
  const pendingLines = [{ itemId: pendingItem, start, returnAt, quantity: 1 }];
  const pendingRequest = { operation: 'acquirePaidBooking', args: { requestId: `booking_${transitionBookingId}`, bookingId: transitionBookingId, bookingRevision: 1, verificationState: 'pending', paymentEvidence: { status: 'succeeded', paymentIntentId: 'pi_synthetic_pending', paidAt: start }, items: pendingLines } };
  const pendingClaim = await call(pendingRequest);
  assert.equal(pendingClaim.status, 'confirmed');
  assert.equal(pendingClaim.result.holdsStock, true);
  const pendingAcquire = { operation: 'acquire', args: { requestId: `booking_${transitionBookingId}`, items: pendingLines } };
  const approvedClaim = await call(pendingAcquire);
  assert.equal(approvedClaim.status, 'confirmed');
  assert.equal(approvedClaim.result.state, 'execution_started');
  assert.equal(approvedClaim.result.fingerprint, pendingClaim.result.fingerprint);
  assert.equal((await call({ operation: 'acquire', args: { ...pendingAcquire.args, items: [{ ...pendingLines[0], quantity: 2 }] } })).status, 'unknown');
  assert.equal((await call({ operation: 'beginExecution', args: { id: `booking_${transitionBookingId}`, fingerprint: pendingClaim.result.fingerprint, executionKey: `booking_execution_${transitionBookingId}` } })).status, 'confirmed');
  assert.equal((await call({ operation: 'acquire', args: { requestId: 'pending-competing-booking', items: pendingLines } })).status, 'capacity_conflict');
  const stockReceipt = { kind: 'booking_confirmation', bookingId: transitionBookingId, bookingRevision: 2, managerRequestId: `booking_${transitionBookingId}`, fingerprint: pendingClaim.result.fingerprint, executionKey: `booking_execution_${transitionBookingId}`, appliedAt: start, windows: [{ managerItemId: pendingItem, start, end: returnAt + 3600000, quantity: 1 }] };
  const mirrored = await managerBackend.client.action(makeFunctionReference('cross_stock_fixture:convert'), { booking: { id: transitionBookingId, revision: 2, status: 'confirmed', start, end: returnAt, lineItems: [], physicalReservations: [{ rmv2ItemId: pendingItem, qty: 1, start, end: returnAt + 3600000 }], stockApplicationReceipt: stockReceipt } });
  assert.equal(mirrored.receipts[0].outcome, 'applied');
  assert.equal(mirrored.receipts[0].stockAcknowledgement.fingerprint, pendingClaim.result.fingerprint);
  const converted = (await managerBackend.client.query(inspect, {})).claims.filter(row => row.requestId === `booking_${transitionBookingId}`);
  assert.equal(converted.length, 1);
  assert.equal(converted[0].state, 'converted');
  assert.equal(converted[0].holdsStock, false);
  assert.equal((await call({ operation: 'acquire', args: { requestId: 'pending-competing-after-conversion', items: pendingLines } })).status, 'capacity_conflict');
  console.log('PASS synthetic paid-pending to confirmed Manager transition: transport replay preserves one claim, rejects changed units, and converts only against the exact mirror.');
  await runFirstImport(siteBackend,managerBackend,seed,inspect);
  console.log(`PASS ${testKey?'Stripe sandbox hosted':'simulated provider'} upgrade and actual sync: lost manager response leaves receipt pending; a newer revision and retry acknowledge the already-converted claim.`);
  console.log(`PASS actual exporter, authenticated sync and lost-response recovery for zero-price and ${downgradeCase ? 'Stripe-test downgrade and upgrade' : 'simulated-provider upgrade'} swaps. Test copies override gates and bridge; production HTTPS is not tested.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(cleanup);
