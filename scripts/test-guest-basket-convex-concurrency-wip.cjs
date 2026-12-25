// Disposable local backend only. This does not enable or qualify production cutover.
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), net = require("node:net"), crypto = require("node:crypto");
const { spawn, execFileSync } = require("node:child_process");
const { ConvexHttpClient } = require("convex/browser");
const { makeFunctionReference } = require("convex/server");

const root = path.resolve(__dirname, ".."), workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-basket-runtime-"));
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
  fs.writeFileSync(path.join(workspace, "convex/basket_runtime_fixture.ts"), `
import { v } from "convex/values";
import { action, mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { reserveCheckoutSnapshot, bindPendingBookingInTransaction, bindCheckoutForBookingInTransaction } from "./guestBasketSnapshot";
export const seed = mutation({args:{},handler:async(ctx)=>ctx.db.insert("listings",{slug:"fixture-camera",title:"Fixture camera",category:"camera",pricing:{daily:10},depositAmount:0,components:[],active:true})});
export const seedAccounts = mutation({args:{},handler:async(ctx)=>{
  const now=Date.now();
  for(const name of ["alpha","beta","expired","cutover"]) {
    const accountId=await ctx.db.insert("accounts",{email:name+"@fixture.invalid",createdAt:now,emailVerifiedAt:now});
    await ctx.db.insert("sessions",{token:"fixture-account-"+name,accountId,expiresAt:now+(name==="expired"?-1000:3600000)});
  }
}});
export const reservePaid = mutation({args:{nonce:v.string(),revision:v.number(),fingerprint:v.string(),listingId:v.id("listings")},handler:async(ctx,a)=>{
  const leaseId="fixture-paid-lease-0001",sessionId="cs_test_fixture_paid",start=Date.parse("2030-01-01T00:00:00Z"),end=Date.parse("2030-01-02T00:00:00Z");
  const item={listingId:a.listingId,start,end,qty:1,pickupTime:"10:00",returnTime:"10:00"};
  const reservation=await reserveCheckoutSnapshot(ctx,{capability:a.nonce,expectedRevision:a.revision,fingerprint:a.fingerprint,leaseId,checkout:{items:[item],expectedTotalDue:10},authoritativeTotalPence:1000});
  const bookingId=await ctx.db.insert("bookings",{status:"pending_payment",lineItems:[{...item,title:"Fixture camera",lineTotal:10}],fulfilment:"pickup",deliveryFee:0,subtotal:10,discount:0,depositAmount:0,total:10,currency:"GBP",checkoutExpectedAmountPence:1000});
  await bindPendingBookingInTransaction(ctx,{capability:a.nonce,leaseId,generation:reservation.generation,bookingId});
  await ctx.db.patch(bookingId,{stripeCheckoutSessionId:sessionId,checkoutPaidAt:Date.now(),checkoutPaymentStatus:"paid",status:"pending_verification"});
  await bindCheckoutForBookingInTransaction(ctx,await ctx.db.get(bookingId),sessionId);
  return bookingId;
}});
export const reserveAccount = action({args:{token:v.string(),revision:v.number(),fingerprint:v.string(),listingId:v.id("listings")},handler:async(ctx,a)=>{
  const start=Date.parse("2030-01-01T00:00:00Z"),end=Date.parse("2030-01-02T00:00:00Z");
  const item={listingId:a.listingId,start,end,qty:1,pickupTime:"10:00",returnTime:"10:00"};
  return ctx.runMutation((internal as any).accountBasketSnapshot.reserveCheckout,{token:a.token,expectedRevision:a.revision,fingerprint:a.fingerprint,leaseId:"fixture-account-paid-lease",checkout:{items:[item],expectedTotalDue:10},authoritativeTotalPence:1000});
}});
export const reserveMembership = action({args:{token:v.string(),revision:v.number(),fingerprint:v.string(),listingId:v.id("listings"),requestId:v.optional(v.string()),quoteProof:v.optional(v.string()),leaseId:v.string()},handler:async(ctx,a)=>{
  const start=Date.parse("2030-01-01T00:00:00Z"),end=Date.parse("2030-01-02T00:00:00Z");
  const item={listingId:a.listingId,start,end,qty:1,pickupTime:"10:00",returnTime:"10:00"};
  return ctx.runMutation((internal as any).accountBasketSnapshot.reserveCheckout,{token:a.token,expectedRevision:a.revision,fingerprint:a.fingerprint,leaseId:a.leaseId,checkout:{items:[item],selectedMembership:{tier:"pro",intro:"trial"},expectedTotalDue:10},authoritativeTotalPence:1000,...(a.requestId?{membershipRequestId:a.requestId}:{}),...(a.quoteProof?{quoteProof:a.quoteProof}:{})});
}});
export const bindAccountPaid = mutation({args:{token:v.string(),capability:v.string(),generation:v.number(),listingId:v.id("listings")},handler:async(ctx,a)=>{
  const session=await ctx.db.query("sessions").withIndex("by_token",q=>q.eq("token",a.token)).unique();
  if(!session)throw Error("Fixture account session unavailable");
  const start=Date.parse("2030-01-01T00:00:00Z"),end=Date.parse("2030-01-02T00:00:00Z");
  const item={listingId:a.listingId,start,end,qty:1,pickupTime:"10:00",returnTime:"10:00"};
  const bookingId=await ctx.db.insert("bookings",{accountId:session.accountId,status:"pending_payment",lineItems:[{...item,title:"Fixture camera",lineTotal:10}],fulfilment:"pickup",deliveryFee:0,subtotal:10,discount:0,depositAmount:0,total:10,currency:"GBP",checkoutExpectedAmountPence:1000});
  await bindPendingBookingInTransaction(ctx,{capability:a.capability,leaseId:"fixture-account-paid-lease",generation:a.generation,bookingId});
  await ctx.db.patch(bookingId,{stripeCheckoutSessionId:"cs_test_fixture_account_paid",checkoutPaidAt:Date.now(),checkoutPaymentStatus:"paid",status:"pending_verification"});
  await bindCheckoutForBookingInTransaction(ctx,await ctx.db.get(bookingId),"cs_test_fixture_account_paid");
  return bookingId;
}});
export const bindAccountCutover = mutation({args:{token:v.string(),capability:v.string(),generation:v.number(),listingId:v.id("listings")},handler:async(ctx,a)=>{
  const session=await ctx.db.query("sessions").withIndex("by_token",q=>q.eq("token",a.token)).unique();
  if(!session)throw Error("Fixture account session unavailable");
  const start=Date.parse("2030-01-01T00:00:00Z"),end=Date.parse("2030-01-02T00:00:00Z");
  const item={listingId:a.listingId,start,end,qty:1,pickupTime:"10:00",returnTime:"10:00"};
  const bookingId=await ctx.db.insert("bookings",{accountId:session.accountId,status:"pending_payment",lineItems:[{...item,title:"Fixture camera",lineTotal:10}],fulfilment:"pickup",deliveryFee:0,subtotal:10,discount:0,depositAmount:0,total:10,currency:"GBP",checkoutExpectedAmountPence:1000,agreementRequestId:"fixture-cutover-attempt-01",checkoutInputFingerprint:"a".repeat(64)});
  await bindPendingBookingInTransaction(ctx,{capability:a.capability,leaseId:"fixture-account-paid-lease",generation:a.generation,bookingId});
  await ctx.db.patch(bookingId,{stripeCheckoutSessionId:"cs_test_fixture_cutover"});
  await bindCheckoutForBookingInTransaction(ctx,await ctx.db.get(bookingId),"cs_test_fixture_cutover");
  return bookingId;
}});
export const seedGuestCutover = mutation({args:{seedHash:v.string(),membershipRequestId:v.string(),listingId:v.id("listings"),requestId:v.string(),activated:v.boolean()},handler:async(ctx,a)=>{
  const now=Date.now(),accountId=await ctx.db.insert("accounts",{email:a.activated?"guest-activated@fixture.invalid":"guest-cutover@fixture.invalid",createdAt:now,emailVerificationRequired:!a.activated,checkoutSeedHash:a.seedHash,...(a.activated?{stripeSubscriptionId:"sub_fixture_activated"}:{})});
  const membershipId=await ctx.db.insert("membership_checkouts",{accountId,tier:"pro",intro:"none",requestId:a.membershipRequestId,createdAt:now,expiresAt:now+60000,state:a.activated?"complete":"open",termsVersion:"fixture",consentAt:now});
  const item={listingId:a.listingId,start:Date.parse("2030-01-01T00:00:00Z"),end:Date.parse("2030-01-02T00:00:00Z"),qty:1,pickupTime:"10:00",returnTime:"10:00"};
  return ctx.db.insert("bookings",{accountId,membershipCheckoutId:membershipId,status:"pending_payment",lineItems:[{...item,title:"Fixture camera",lineTotal:10}],fulfilment:"pickup",deliveryFee:0,subtotal:10,discount:0,depositAmount:0,total:10,currency:"GBP",agreementRequestId:a.requestId,checkoutInputFingerprint:"a".repeat(64),stripeCheckoutSessionId:"cs_test_guest_cutover"});
}});
export const lookupCutover = action({args:{requestId:v.string(),fingerprint:v.string(),accountToken:v.optional(v.string()),membershipRequestId:v.optional(v.string()),capability:v.optional(v.string()),leaseId:v.optional(v.string()),recoveryAcrossCutover:v.optional(v.boolean())},handler:async(ctx,a)=>ctx.runQuery((internal as any).bookings.checkoutAttempt,{requestId:a.requestId,checkoutInputFingerprint:a.fingerprint,...(a.accountToken?{accountToken:a.accountToken}:{}),...(a.membershipRequestId?{membershipRequestId:a.membershipRequestId}:{}),...(a.capability&&a.leaseId?{basketLease:{capability:a.capability,leaseId:a.leaseId}}:{}),...(a.recoveryAcrossCutover?{recoveryAcrossCutover:true}:{})})});
export const rotateSession = mutation({args:{token:v.string()},handler:async(ctx,a)=>{
  const session=await ctx.db.query("sessions").withIndex("by_token",q=>q.eq("token",a.token)).unique();
  if(!session)throw Error("Fixture account session unavailable");
  await ctx.db.insert("sessions",{token:"fixture-account-alpha-new",accountId:session.accountId,expiresAt:Date.now()+3600000});
  await ctx.db.delete(session._id);
}});
export const reconcile = action({args:{bookingId:v.id("bookings")},handler:async(ctx,a)=>ctx.runMutation((internal as any).guestBasketSnapshot.reconcileBooking,a)});
`);
  const cache = path.join(os.homedir(), ".cache", "convex", "binaries");
  const version = fs.existsSync(cache) && fs.readdirSync(cache).sort().reverse().find(name => /^precompiled-[\w.-]+$/.test(name) && fs.existsSync(path.join(cache, name, "convex-local-backend")));
  assert(version, "A cached Convex backend is required for the local fixture");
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
  if (!output.includes("[Local]") || !output.includes("Convex functions ready!")) throw Error("Disposable local backend did not become ready");
  const gatewaySecret = "fixture_gateway_secret_0123456789abcdef", clientKey = "2".repeat(64);
  for (const [name, value] of [["GUEST_BASKET_CHECKOUT_ENABLED", "true"], ["GUEST_BASKET_INGRESS_ENABLED", "true"], ["GUEST_BASKET_GATEWAY_SECRET", gatewaySecret], ["GUEST_BASKET_SIGNING_SECRET", "fixture_signing_secret_0123456789abcdef"], ["ACCOUNT_BASKET_SNAPSHOT_ENABLED", "true"], ["ACCOUNT_BASKET_SNAPSHOT_SECRET", "fixture_account_secret_0123456789abcdef"]]) {
    execFileSync(cli, ["env", "set", name, value], { cwd: workspace, env, stdio: "ignore", timeout: 30000 });
  }
  const client = new ConvexHttpClient(`http://127.0.0.1:${cloudPort}`);
  const ref = name => makeFunctionReference(`guestBasketIngress:${name}`);
  const issued = await client.mutation(ref("issue"), { gatewaySecret, clientKey, nonce: "1".repeat(64) });
  const common = { gatewaySecret, clientKey, capability: issued.capability, expectedRevision: 0 };
  const requests = [
    { ...common, requestId: "fixture-request-0001", command: { type: "promo", promo: "FIXTURE" } },
    { ...common, requestId: "fixture-request-0002", command: { type: "add", line: { key: "fixture", listingId: "camera", start: "2030-01-01", end: "2030-01-02" } } },
  ];
  const results = await Promise.allSettled(requests.map(args => client.mutation(ref("execute"), args)));
  const winner = results.findIndex(result => result.status === "fulfilled");
  assert.notEqual(winner, -1);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1, "Only one competing revision can commit");
  const committed = results[winner].value;
  assert.equal(committed.revision, 1);
  assert.deepEqual(await client.mutation(ref("execute"), requests[winner]), committed, "A retry returns the committed snapshot");
  await assert.rejects(() => client.mutation(ref("execute"), requests[1 - winner]), /changed|previous attempt/i);
  assert.deepEqual(await client.mutation(ref("read"), { gatewaySecret, clientKey, capability: issued.capability }), committed);
  const cleared = await client.mutation(ref("execute"), { ...common, expectedRevision: 1, requestId: "fixture-clear-0001", command: { type: "clear" } });
  assert.deepEqual(cleared.snapshot, { items: [], promo: null, membership: null });
  assert.equal(cleared.revision, 2);
  await assert.rejects(() => client.mutation(ref("execute"), requests[winner]), /changed|previous attempt/i, "An old retry cannot replace the later clear");
  const fixture = name => makeFunctionReference(`basket_runtime_fixture:${name}`);
  await client.mutation(fixture("seedAccounts"), {});
  const accountRef = name => makeFunctionReference(`accountBasketSnapshot:${name}`);
  const alpha = "fixture-account-alpha", beta = "fixture-account-beta";
  const alphaInitial = await client.mutation(accountRef("read"), {token:alpha});
  const betaInitial = await client.mutation(accountRef("read"), {token:beta});
  assert.deepEqual(alphaInitial.snapshot, {items:[],promo:null,membership:null});
  assert.deepEqual(betaInitial.snapshot, {items:[],promo:null,membership:null});
  await assert.rejects(() => client.mutation(accountRef("read"), {token:"fixture-account-expired"}), /unavailable/i, "Expired account session cannot read a basket");
  await assert.rejects(() => client.mutation(accountRef("read"), {token:"fixture-account-unknown"}), /unavailable/i, "Unknown account session cannot read a basket");
  const accountRequests = ["ALPHA1","ALPHA2"].map((promo,index)=>({token:alpha,expectedRevision:alphaInitial.revision,requestId:`account-fixture-race-000${index}`,command:{type:"promo",promo}}));
  const accountRace=await Promise.allSettled(accountRequests.map(args=>client.mutation(accountRef("execute"),args)));
  const accountWinner=accountRace.findIndex(result=>result.status==="fulfilled");
  assert.notEqual(accountWinner,-1);
  assert.equal(accountRace.filter(result=>result.status==="fulfilled").length,1,"Account concurrent writes share one revision fence");
  const accountCommitted=accountRace[accountWinner].value;
  assert.deepEqual(await client.mutation(accountRef("execute"),accountRequests[accountWinner]),accountCommitted,"Account retry is idempotent");
  await assert.rejects(()=>client.mutation(accountRef("execute"),accountRequests[1-accountWinner]),/changed|previous attempt/i);
  assert.deepEqual(await client.mutation(accountRef("read"),{token:beta}),betaInitial,"Other account basket remains independent");
  assert.deepEqual(await client.mutation(ref("read"),{gatewaySecret,clientKey,capability:issued.capability}),cleared,"Account changes do not modify guest basket");
  const listingId = await client.mutation(fixture("seed"), {});
  const paidLine = { key: "fixture-paid", listingId, start: "2030-01-01", end: "2030-01-02", pickupTime: "10:00", returnTime: "10:00" };
  const cutoverToken="fixture-account-cutover";
  const cutoverInitial=await client.mutation(accountRef("read"),{token:cutoverToken});
  const cutoverBasket=await client.mutation(accountRef("execute"),{token:cutoverToken,expectedRevision:cutoverInitial.revision,requestId:"fixture-cutover-add-0001",command:{type:"add",line:{...paidLine,key:"cutover-account"}}});
  const cutoverReservation=await client.action(fixture("reserveAccount"),{token:cutoverToken,revision:cutoverBasket.revision,fingerprint:cutoverBasket.fingerprint,listingId});
  const cutoverBooking=await client.mutation(fixture("bindAccountCutover"),{token:cutoverToken,capability:cutoverReservation.capability,generation:cutoverReservation.generation,listingId});
  const lookup={requestId:"fixture-cutover-attempt-01",fingerprint:"a".repeat(64),accountToken:cutoverToken,capability:cutoverReservation.capability,leaseId:"fixture-account-paid-lease"};
  execFileSync(cli,["env","set","GUEST_BASKET_CHECKOUT_ENABLED","false"],{cwd:workspace,env,stdio:"ignore",timeout:30000});
  const found=await client.action(fixture("lookupCutover"),lookup);
  assert.equal(found.bookingId,cutoverBooking);assert.equal(found.sessionId,"cs_test_fixture_cutover");
  await assert.rejects(()=>client.action(fixture("lookupCutover"),{...lookup,accountToken:"fixture-account-beta"}),/basket checkout is unavailable/i,"another account cannot look up the saved session");
  await assert.rejects(()=>client.action(fixture("lookupCutover"),{...lookup,accountToken:undefined}),/basket checkout is unavailable/i,"a missing account session is rejected");
  await assert.rejects(()=>client.action(fixture("lookupCutover"),{...lookup,fingerprint:"b".repeat(64)}),/basket checkout is unavailable/i,"changed checkout evidence is rejected");
  await assert.rejects(()=>client.action(fixture("lookupCutover"),{...lookup,leaseId:"another-basket-lease-001"}),/another basket session/i,"another lease is rejected");
  execFileSync(cli,["env","set","GUEST_BASKET_CHECKOUT_ENABLED","true"],{cwd:workspace,env,stdio:"ignore",timeout:30000});
  await assert.rejects(()=>client.action(fixture("lookupCutover"),{...lookup,accountToken:"fixture-account-beta",recoveryAcrossCutover:true}),/basket checkout is unavailable/i,"initial cross-cutover recovery remains owner-scoped if the flag changes before lookup");
  const guestRequest="fixture-guest-membership-request-00000001";
  const guestBooking=await client.mutation(fixture("seedGuestCutover"),{membershipRequestId:guestRequest,seedHash:crypto.createHash("sha256").update(guestRequest).digest("hex"),listingId,requestId:"fixture-guest-cutover-0001",activated:false});
  const guestLookup={requestId:"fixture-guest-cutover-0001",fingerprint:"a".repeat(64),membershipRequestId:guestRequest};
  assert.equal((await client.action(fixture("lookupCutover"),guestLookup)).bookingId,guestBooking,"matching seeded guest capability recovers the saved session");
  await assert.rejects(()=>client.action(fixture("lookupCutover"),{...guestLookup,membershipRequestId:"wrong-membership-request-000000000001"}),/basket checkout is unavailable/i);
  await assert.rejects(()=>client.action(fixture("lookupCutover"),{...guestLookup,membershipRequestId:undefined}),/basket checkout is unavailable/i);
  const activatedRequest="fixture-activated-membership-request-00000001";
  const activatedBooking=await client.mutation(fixture("seedGuestCutover"),{membershipRequestId:activatedRequest,seedHash:crypto.createHash("sha256").update(activatedRequest).digest("hex"),listingId,requestId:"fixture-guest-activated-0001",activated:true});
  assert.equal((await client.action(fixture("lookupCutover"),{requestId:"fixture-guest-activated-0001",fingerprint:"a".repeat(64),membershipRequestId:activatedRequest})).bookingId,activatedBooking,"a verified guest with a recorded subscription retains exact checkout recovery");
  const accountCleared=await client.mutation(accountRef("execute"),{token:alpha,expectedRevision:accountCommitted.revision,requestId:"fixture-account-clear-0001",command:{type:"clear"}});
  const accountPay=await client.mutation(accountRef("execute"),{token:alpha,expectedRevision:accountCleared.revision,requestId:"fixture-account-add-0001",command:{type:"add",line:{...paidLine,key:"account-paid"}}});
  const setCutover = value => execFileSync(cli, ["env", "set", "GUEST_BASKET_CHECKOUT_ENABLED", value], { cwd: workspace, env, stdio: "ignore", timeout: 30000 });
  const accountReserveArgs={token:alpha,revision:accountPay.revision,fingerprint:accountPay.fingerprint,listingId};
  setCutover("false");
  await assert.rejects(()=>client.action(fixture("reserveAccount"),accountReserveArgs),/basket checkout is unavailable/i,"a disabled cutover blocks new account leases in the actual transaction");
  assert.deepEqual(await client.mutation(accountRef("read"),{token:alpha}),accountPay,"a rejected reservation leaves the account basket unchanged");
  setCutover("true");
  const accountReservation=await client.action(fixture("reserveAccount"),accountReserveArgs);
  setCutover("false");
  assert.deepEqual(await client.action(fixture("reserveAccount"),accountReserveArgs),accountReservation,"an existing account lease remains replayable after disable");
  setCutover("true");
  await assert.rejects(()=>client.mutation(accountRef("execute"),{token:alpha,expectedRevision:accountPay.revision,requestId:"fixture-account-late-0001",command:{type:"promo",promo:"LATE"}}),/progress/i,"Account lease fences edits");
  const accountBooking=await client.mutation(fixture("bindAccountPaid"),{token:alpha,capability:accountReservation.capability,generation:accountReservation.generation,listingId});
  await client.mutation(fixture("rotateSession"),{token:alpha});
  await assert.rejects(()=>client.mutation(accountRef("read"),{token:alpha}),/unavailable/i,"Revoked session cannot read paid account basket");
  const accountResolutions=await Promise.all([client.action(fixture("reconcile"),{bookingId:accountBooking}),client.action(fixture("reconcile"),{bookingId:accountBooking})]);
  assert.deepEqual(accountResolutions.map(result=>result.outcome).sort(),["already_resolved","paid"],"Account paid reconciliation resolves once after session rotation");
  const rotated="fixture-account-alpha-new";
  const accountAfterPaid=await client.mutation(accountRef("read"),{token:rotated});
  assert.deepEqual(accountAfterPaid.snapshot,{items:[],promo:null,membership:null});
  assert.equal(accountAfterPaid.revision,accountPay.revision+1);
  assert.equal(accountAfterPaid.checkoutResolution?.sessionId,"cs_test_fixture_account_paid");
  const accountNew=await client.mutation(accountRef("execute"),{token:rotated,expectedRevision:accountAfterPaid.revision,requestId:"fixture-account-new-0001",command:{type:"add",line:{...paidLine,key:"account-newer"}}});
  assert.deepEqual(await client.action(fixture("reconcile"),{bookingId:accountBooking}),{outcome:"already_resolved"});
  assert.deepEqual(await client.mutation(accountRef("read"),{token:rotated}),accountNew,"Delayed account paid retry preserves newer basket");
  assert.deepEqual(await client.mutation(accountRef("read"),{token:beta}),betaInitial,"Account paid reconciliation preserves the other account");
  const beforePay = await client.mutation(ref("execute"), { ...common, expectedRevision: 2, requestId: "fixture-paid-add-0001", command: { type: "add", line: paidLine } });
  const guestReserveArgs={ nonce: "1".repeat(64), revision: beforePay.revision, fingerprint: beforePay.fingerprint, listingId };
  setCutover("false");
  await assert.rejects(()=>client.mutation(fixture("reservePaid"),guestReserveArgs),/basket checkout is unavailable/i,"a disabled cutover blocks the shared guest transaction before booking insert");
  assert.deepEqual(await client.mutation(ref("read"),{gatewaySecret,clientKey,capability:issued.capability}),beforePay);
  setCutover("true");
  const bookingId = await client.mutation(fixture("reservePaid"), guestReserveArgs);
  const competingAfterLease = { ...common, expectedRevision: beforePay.revision, requestId: "fixture-late-edit-0001", command: { type: "promo", promo: "LATER" } };
  await assert.rejects(() => client.mutation(ref("execute"), competingAfterLease), /progress/i, "An active checkout lease fences another edit");
  const resolutions = await Promise.all([client.action(fixture("reconcile"), { bookingId }), client.action(fixture("reconcile"), { bookingId })]);
  assert.deepEqual(resolutions.map(result => result.outcome).sort(), ["already_resolved", "paid"], "Competing paid reconciliations resolve once");
  const afterPay = await client.mutation(ref("read"), { gatewaySecret, clientKey, capability: issued.capability });
  assert.deepEqual(afterPay.snapshot, { items: [], promo: null, membership: null });
  assert.equal(afterPay.revision, beforePay.revision + 1);
  assert.equal(afterPay.checkoutResolution?.sessionId, "cs_test_fixture_paid");
  await assert.rejects(() => client.mutation(ref("execute"), competingAfterLease), /changed/i, "An old edit cannot replace the paid cleanup revision");
  const newer = await client.mutation(ref("execute"), { ...common, expectedRevision: afterPay.revision, requestId: "fixture-new-cart-0001", command: { type: "add", line: { ...paidLine, key: "newer" } } });
  assert.deepEqual(await client.action(fixture("reconcile"), { bookingId }), { outcome: "already_resolved" }, "A delayed paid retry does not repeat cleanup");
  assert.deepEqual(await client.mutation(ref("read"), { gatewaySecret, clientKey, capability: issued.capability }), newer, "A delayed paid retry preserves the newer basket");
  const betaAdded=await client.mutation(accountRef("execute"),{token:beta,expectedRevision:betaInitial.revision,requestId:"fixture-beta-add-0001",command:{type:"add",line:{...paidLine,key:"beta-member"}}});
  const betaMember=await client.mutation(accountRef("execute"),{token:beta,expectedRevision:betaAdded.revision,requestId:"fixture-beta-member-0001",command:{type:"membership",membership:{tier:"pro",intro:"trial"}}});
  const consentId="fixture-membership-acceptance-00000001", memberLease="fixture-membership-lease-00001", proof=`${Date.now()+600000}.${"a".repeat(64)}`;
  const memberArgs={token:beta,revision:betaMember.revision,fingerprint:betaMember.fingerprint,listingId,leaseId:memberLease};
  await assert.rejects(()=>client.action(fixture("reserveMembership"),memberArgs),/accept.*membership/i,"Account membership reservation requires consent");
  const consent={token:beta,revision:betaMember.revision,fingerprint:betaMember.fingerprint,quoteProof:proof,termsVersion:"2026-12-membership-v12",requestId:consentId,leaseId:memberLease,tier:"pro",intro:"trial"};
  assert.deepEqual(await client.mutation(accountRef("acceptMembership"),consent),{accepted:true});
  assert.deepEqual(await client.mutation(accountRef("acceptMembership"),consent),{accepted:true},"Membership acceptance retry is idempotent");
  await assert.rejects(()=>client.mutation(accountRef("acceptMembership"),{...consent,quoteProof:`${Date.now()+600000}.${"b".repeat(64)}`}),/cannot be reused/i,"Membership request cannot be reused with another quote");
  await assert.rejects(()=>client.action(fixture("reserveMembership"),{...memberArgs,requestId:consentId,quoteProof:`${Date.now()+600000}.${"b".repeat(64)}`}),/accept.*membership/i,"Reservation rejects consent for a different quote");
  await assert.rejects(()=>client.action(fixture("reserveMembership"),{...memberArgs,leaseId:"fixture-membership-other-lease",requestId:consentId,quoteProof:proof}),/accept.*membership/i,"Reservation rejects consent for another lease");
  const memberReservation=await client.action(fixture("reserveMembership"),{...memberArgs,requestId:consentId,quoteProof:proof});
  assert.equal(memberReservation.revision,betaMember.revision);
  assert.deepEqual(await client.action(fixture("reserveMembership"),{...memberArgs,requestId:consentId,quoteProof:proof}),memberReservation,"Same lease and consent retry is idempotent");
  await assert.rejects(()=>client.mutation(accountRef("execute"),{token:beta,expectedRevision:betaMember.revision,requestId:"fixture-beta-after-lease",command:{type:"clear"}}),/progress/i);
  console.log("PASS disposable Convex guest and account baskets: isolation, competing revisions, retry, lease and synthetic paid reconciliation; no production cutover");
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(async () => {
  if (child?.pid) {
    try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    for (let attempt = 0; attempt < 50 && child.exitCode === null && child.signalCode === null; attempt++) await delay(100);
    if (child.exitCode === null && child.signalCode === null) try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  fs.rmSync(workspace, { recursive: true, force: true });
});
