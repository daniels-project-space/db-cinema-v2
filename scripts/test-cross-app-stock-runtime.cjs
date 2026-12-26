const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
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
const paidPendingOnly = process.env.SYNTHETIC_PAID_PENDING_ONLY === 'true';
const substitutionOnly = process.env.SYNTHETIC_SUBSTITUTION_ONLY === 'true';
const managerSwapOnly = process.env.SYNTHETIC_MANAGER_SWAP_ONLY === 'true';
const additionAuthorityOnly = process.env.SYNTHETIC_ADDITION_AUTHORITY_ONLY === 'true';
const extensionAuthorityOnly = process.env.SYNTHETIC_EXTENSION_AUTHORITY_ONLY === 'true';
const websiteAdditionOnly = process.env.SYNTHETIC_WEBSITE_ADDITION_ONLY === 'true';
const firstImportOnly = process.env.SYNTHETIC_FIRST_IMPORT_ONLY === 'true';
const dateTransferOnly = process.env.SYNTHETIC_DATE_TRANSFER_ONLY === 'true';
const noHandoverOnly = process.env.SYNTHETIC_NO_HANDOVER_ONLY === 'true';
const noHandoverFinance = process.env.SYNTHETIC_NO_HANDOVER_FINANCE === 'true';
const calendarOnly = process.env.SYNTHETIC_CALENDAR_ONLY === 'true';
const pairedCheckoutOnly = process.env.SYNTHETIC_PAIRED_CHECKOUT_ONLY === 'true';
if (pairedCheckoutOnly && process.env.SYNTHETIC_OFFLINE !== 'true') throw Error('Paired checkout qualification requires an isolated offline runtime.');
if (pairedCheckoutOnly && !fs.readFileSync(path.join(manager, 'convex', 'dbcinema_shared_stock.ts'), 'utf8').includes('reserveBooking')) {
  throw Error('Paired checkout qualification requires a Rental Manager checkout with the reserveBooking stock operation.');
}
const catalogueOnly = process.env.SYNTHETIC_CATALOGUE_ONLY === 'true';
const catalogueTagOrdering = process.env.SYNTHETIC_CATALOGUE_TAG_ORDERING === 'true';
const catalogueLegacy = process.env.SYNTHETIC_CATALOGUE_LEGACY === 'true';
if (catalogueOnly && process.env.SYNTHETIC_OFFLINE !== 'true') throw Error('Catalogue qualification requires the isolated offline runtime.');
if (catalogueLegacy && !catalogueOnly) throw Error('Legacy catalogue mode can only run the isolated catalogue scenario.');
if (catalogueTagOrdering && (!catalogueOnly || catalogueLegacy)) throw Error('Tag ordering requires the current isolated catalogue scenario.');
if (managerSwapOnly && process.env.SYNTHETIC_OFFLINE !== 'true') throw Error('Manager swap qualification requires the isolated offline runtime.');
if ((websiteAdditionOnly || extensionAuthorityOnly) && process.env.SYNTHETIC_OFFLINE !== 'true') throw Error('Rental amendment qualification requires the isolated offline runtime.');
if (firstImportOnly && process.env.SYNTHETIC_OFFLINE !== 'true') throw Error('First-import recovery qualification requires the isolated offline runtime.');
if (dateTransferOnly && process.env.SYNTHETIC_OFFLINE !== 'true') throw Error('Date transfer qualification requires the isolated offline runtime.');
if (noHandoverOnly && process.env.SYNTHETIC_OFFLINE !== 'true') throw Error('No-handover qualification requires the isolated offline runtime.');
if (substitutionOnly && process.env.SYNTHETIC_OFFLINE !== 'true') throw Error('Substitution qualification requires the isolated offline runtime.');
if (calendarOnly && process.env.SYNTHETIC_OFFLINE !== "true") throw Error("Calendar qualification requires the isolated offline runtime.");
if ([pairedCheckoutOnly, calendarOnly, paidPendingOnly, substitutionOnly, firstImportOnly, dateTransferOnly, noHandoverOnly, catalogueOnly, managerSwapOnly, additionAuthorityOnly, websiteAdditionOnly, extensionAuthorityOnly].filter(Boolean).length > 1) throw Error('Select one focused stock scenario.');
if (dateTransferOnly) {
  const dateTransferIntegration = fs.readFileSync(path.join(manager, 'convex', 'sync_dbcinema_web.ts'), 'utf8');
  const dateTransferAuthority = fs.readFileSync(path.join(manager, 'convex', 'dbcinema_shared_stock.ts'), 'utf8');
  if (!dateTransferIntegration.includes('dateStockTransferAcknowledgement') ||
      !dateTransferAuthority.includes('DBCINEMA_PAID_PENDING_DATE_TRANSFER_ENABLED') ||
      !dateTransferAuthority.includes('DBCINEMA_ACTIVE_RETURN_STOCK_TRANSFER_ENABLED')) {
    throw Error('Date-transfer qualification requires a Rental Manager checkout with date acknowledgements, paid-pending v2 and active-return v3.');
  }
}
if (!pairedCheckoutOnly && !calendarOnly && !paidPendingOnly && !substitutionOnly && !firstImportOnly && !dateTransferOnly && !noHandoverOnly && !catalogueOnly) {
  const runtimeSources = ['http.ts', 'dbcinema_shared_stock.ts', 'dbcinema_shared_stock_swaps.ts']
    .map(name => path.join(manager, 'convex', name))
    .filter(file => fs.existsSync(file))
    .map(file => fs.readFileSync(file, 'utf8')).join('\n');
  for (const operation of ['releaseCompensated', 'checkCompensatedRelease']) {
    if (!runtimeSources.includes(`"${operation}"`) && !runtimeSources.includes(`'${operation}'`))
      throw Error(`The selected Rental Manager source does not expose ${operation}, required by the full swap suite.`);
  }
}

function sourceCommit(root) {
  const git = args => execFileSync('git', ['-c', `safe.directory=${root}`, ...args], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  try {
    const commit = git(['rev-parse', 'HEAD']);
    const dirty = Boolean(git(['status', '--porcelain', '--untracked-files=normal', '--', ...sourceEntries]));
    return { commit, dirty };
  } catch {
    return { commit: 'unavailable', dirty: 'unavailable' };
  }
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
  for (const server of [syncProxy, syntheticProvider]) {
    if (!server) continue;
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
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
  const {commit, dirty} = sourceCommit(source);
  console.log(`SOURCE ${name}: ${source} commit=${commit} runtime-source-dirty=${dirty} copied-source-sha256=${sourceHash}`);
  const dependencies = name === 'manager' && process.env.SYNTHETIC_MANAGER_NODE_MODULES
    ? path.resolve(process.env.SYNTHETIC_MANAGER_NODE_MODULES) : path.join(source, 'node_modules');
  if (!fs.statSync(dependencies).isDirectory()) throw Error(`Missing dependency directory: ${dependencies}`);
  fs.symlinkSync(dependencies, path.join(dir, 'node_modules'), 'dir');
  if (dependencies !== path.join(source, 'node_modules')) console.log(`DEPENDENCIES ${name}: ${dependencies}; dependency-content=unverified`);
  fs.copyFileSync(path.join(__dirname, 'fixtures', fixture), path.join(dir, 'convex', 'cross_stock_fixture.ts'));
  if (name === 'manager' && pairedCheckoutOnly) {
    // PDF invoice ingestion is unrelated to stock authority. Do not let the
    // local backend download an external package in the network-isolated run.
    const configPath = path.join(dir, 'convex.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    assert.deepEqual(config.node.externalPackages, ['pdf-parse']);
    config.node.externalPackages = [];
    fs.writeFileSync(configPath, JSON.stringify(config));
    const invoicePath = path.join(dir, 'convex', 'invoice_sync.ts');
    const invoice = fs.readFileSync(invoicePath, 'utf8');
    const pdfImport = 'import { PDFParse } from "pdf-parse";';
    assert.equal(invoice.split(pdfImport).length, 2);
    fs.writeFileSync(invoicePath, invoice.replace(pdfImport, 'class PDFParse { constructor(..._args: any[]) { throw Error("PDF parsing is disabled in this stock-only fixture."); } }'));
  }
  if (name === 'manager' && firstImportOnly) {
    const fixturePath = path.join(dir, 'convex', 'cross_stock_fixture.ts');
    const source = fs.readFileSync(fixturePath, 'utf8');
    const startOfOtherCases = source.indexOf('export const inspectReturnCase');
    const conversion = source.match(/^export const convert = action\(.+$/m)?.[0];
    if (startOfOtherCases < 0 || !conversion) throw Error('Cannot isolate the Manager first-import fixture.');
    fs.writeFileSync(fixturePath, source.slice(0, startOfOtherCases)
      .replace('import { componentReplacementInventoryFingerprint } from "./lib/componentReplacementEvidence";\n', '') + conversion + '\n');
  } else if (name === 'manager' && !pairedCheckoutOnly && (catalogueTagOrdering || !fs.existsSync(path.join(dir, 'convex', 'lib', 'componentReplacementEvidence.ts')))) {
    const fixturePath = path.join(dir, 'convex', 'cross_stock_fixture.ts');
    const source = fs.readFileSync(fixturePath, 'utf8');
    // The pinned date-transfer candidate predates the catalogue-only fixture.
    const catalogueFixture = source.indexOf('export const seedCatalogue =');
    if (catalogueFixture < 0) throw Error('Cannot isolate the Manager stock fixture from catalogue setup.');
    const seedTagOrdering = catalogueTagOrdering ? `
      export const seedTagOrdering = mutation({ args: {}, handler: async ctx => {
        const accountSlug = "dbcinema", productId = 807001;
        const item = await ctx.db.insert("items", { name_canonical:"Sony FX3",name_input:"Sony FX3",slug:"synthetic-tag-fx3",kind:"camera_body",qty:2,unit_kind:"unit",is_marketing_only:false,status:"active",created_at:1,updated_at:1 });
        await ctx.db.insert("hygglo_products",{accountSlug,productId,name:"Sony FX3 camera",isPublished:true,isMarketingOnly:false,isMarketingOnlyOverride:false,marketingOnlyUpdatedAt:456,masterItemId:item,prices:[{days:1,pricePerDay:65}],lastSyncedAt:1});
        return productId;
      }});
      export const setTagOrderingPrice = mutation({ args:{productId:v.number()}, handler:async (ctx,{productId}) => {
        const row = await ctx.db.query("hygglo_products").withIndex("by_account_product",q=>q.eq("accountSlug","dbcinema").eq("productId",productId)).unique();
        if (!row) throw Error("Missing synthetic marketing product");
        await ctx.db.patch(row._id,{prices:[{days:1,pricePerDay:75}]});
      }});
      export const saveTagForDelivery = action({ args:{productId:v.number(),expectedUpdatedAt:v.number()}, handler:async (ctx,args) =>
        ctx.runMutation(internal.hygglo_products.__saveWebsiteMarketingDelivery,{changes:[{...args,marketingOnly:false}]}) });
      export const sendTagDelivery = action({ args:{deliveryId:v.id("storefront_marketing_deliveries")}, handler:async (ctx,args) =>
        ctx.runAction(internal.hygglo_products.__deliverWebsiteMarketing,args) });
      export const ageTagDelivery = mutation({ args:{deliveryId:v.id("storefront_marketing_deliveries")}, handler:async (ctx,{deliveryId}) =>
        ctx.db.patch(deliveryId,{dueAt:0}) });
      export const tagDelivery = query({ args:{deliveryId:v.id("storefront_marketing_deliveries")}, handler:async (ctx,{deliveryId}) => ctx.db.get(deliveryId) });
      export const recoverTagDelivery = action({ args:{}, handler:async ctx => ctx.runAction(internal.hygglo_products.__recoverWebsiteMarketingDeliveries,{}) });
    ` : '';
    const currentCatalogue = catalogueOnly && !catalogueTagOrdering ? `
      export const seedCatalogue = mutation({ args: {}, handler: async ctx => {
        const accountSlug = "dbcinema";
        const add = (name:string,slug:string,kind:"camera_body"|"lens",value:number) => ctx.db.insert("items", {
          name_canonical:name,name_input:name,slug,kind,qty:2,unit_kind:"unit",is_marketing_only:false,
          status:"active",replacement_cost_gbp:value,created_at:1,updated_at:1,
        });
        const bodyId = await add("Sony FX3","review-fx3","camera_body",4000);
        const examples = [
          { productId:801601, original:"Sony 16-35mm f4 lens", gm:"Sony 16-35mm f2.8 GM" },
          { productId:807001, original:"Sony 70-200mm f4 lens", gm:"Sony 70-200mm f2.8 GM" },
          { productId:809999, original:"Sony 24-70mm f4 lens", gm:null },
        ];
        return Promise.all(examples.map(async ({productId,original,gm}) => {
          const name = "Sony FX3 and " + original, sourceUrl = "https://www.hygglo.com/uk/i/catalogue-test-" + productId;
          const sourceExcerpt = "1x " + original;
          await ctx.db.insert("hygglo_products",{accountSlug,productId,name,isPublished:true,isMarketingOnly:false,isMarketingOnlyOverride:false,
            marketingOnlyUpdatedAt:456,prices:[{days:1,pricePerDay:65}],listings:[{publicUrl:sourceUrl}],lastSyncedAt:1});
          const listingId = await ctx.db.insert("online_listings", { account_slug:accountSlug,product_id:productId,name,
            description:"PRIVATE seller notes\\nContents: • 1x Sony FX3 • " + sourceExcerpt,
            is_published:true,public_url:sourceUrl,updated_at:1 });
          const replacementId = gm ? await add(gm,"review-gm-" + productId,"lens",2500) : null;
          await ctx.db.insert("listing_resolution_override",{account_slug:accountSlug,product_id:productId,components:[{item_id:bodyId,qty:1}],updated_at:1});
          return {productId,original,gm,bodyId,replacementId,listingId,sourceUrl,sourceExcerpt,descriptor:"declared:product-" + productId};
        }));
      }});
      export const changeCatalogueCopy = mutation({ args:{listingId:v.id("online_listings")},
        handler:async (ctx,{listingId}) => ctx.db.patch(listingId,{description:"Seller copy no longer names that lens."}) });
      export const seedTwoCameraKit = mutation({ args:{body:v.id("items")}, handler:async (ctx,{body}) => {
        const accountSlug = "dbcinema", productId = 1048266;
        const item = (name:string,slug:string,kind:"camera_body"|"lens"|"support",qty:number,value:number) => ctx.db.insert("items",{
          name_canonical:name,name_input:name,slug,kind,qty,unit_kind:"unit",status:"active",is_marketing_only:false,
          replacement_cost_gbp:value,created_at:1,updated_at:1,
        });
        const [lens,tripod,other] = await Promise.all([
          item("Sony GM 24-70mm f2.8","two-kit-lens","lens",3,2000),
          item("Small rig tripod","two-kit-tripod","support",2,300),
          item("Sirui tripod","independent-tripod","support",8,300),
        ]);
        await ctx.db.insert("hygglo_products",{accountSlug,productId,name:"2x Sony FX3 Cameras, 24–70mm GM Lenses and Tripods",
          description:"Included in this kit:\\n- 2x Sony FX3\\n- 2x Sony GM 24-70mm f2.8\\n- 2x tripod",
          isPublished:true,isMarketingOnly:false,isMarketingOnlyOverride:false,marketingOnlyUpdatedAt:456,
          prices:[{days:1,pricePerDay:120}],lastSyncedAt:1});
        await ctx.db.insert("listing_resolution_override",{ account_slug:accountSlug,product_id:productId,updated_at:1,
          components:[body,lens,tripod].map(item_id=>({item_id,qty:2})) });
        return {productId,body,lens,tripod,other};
      }});
      export const competingTripodOrder = mutation({ args:{itemId:v.id("items"), date:v.string(), state:v.union(v.literal("pending_review"),v.literal("confirmed"),v.literal("cancelled")), sequence:v.optional(v.number())},
        handler:async (ctx,{itemId,date,state,sequence=0}) => {
          const orderId = "synthetic-two-camera-tripod-" + itemId + "-" + sequence;
          const existing = await ctx.db.query("reservations").withIndex("by_hygglo_order_id",q=>q.eq("hygglo_order_id",orderId)).unique();
          if (existing) { await ctx.db.patch(existing._id,{status:state}); return existing._id; }
          return await ctx.db.insert("reservations",{created_at:Date.now(),status:state,account_slug:"dbcinema",renter_name:"Same synthetic renter",
            hygglo_order_id:orderId,start_date:date,end_date:date,resolved_items:[{item_id:itemId,item_name_canonical:"Fixture tripod",confidence:1,qty:1}]});
        } });
      export const seedIndexedTripodOrder = mutation({args:{itemId:v.id("items"),date:v.string()}, handler:async (ctx,{itemId,date})=>{
        const account_slug = "dbcinema";
        await ctx.db.insert("hygglo_product_index",{account_slug,product_id:802801,item_id:itemId,source:"manual",evidence_count:1,created_at:1,last_seen_at:1});
        const document = { created_at:Date.now(),status:"confirmed",account_slug,hygglo_order_id:"legacy-indexed-tripod",
          start_date:date,end_date:date,hygglo_items:[{name:"Small rig tripod",image_url:null,product_id:802801,qty:2,type:"listing"}] };
        return ctx.db.insert("reservations",document);
      }});
      export const seedTripodBlackout = mutation({args:{itemId:v.id("items"),date:v.string()}, handler:async (ctx,{itemId,date})=>
        ctx.db.insert("owner_unavailability",{item_id:itemId,start_date:date,end_date:date,created_at:Date.now()}) });
      import { checkRentalStock } from "./lib/renter_stock";
      export const quoteTripodStock = query({args:{date:v.string(),returnTime:v.string()}, handler:(ctx,{date,returnTime})=>
        checkRentalStock(ctx,{item_name:"Small rig tripod",start_date:date,end_date:date,pickup_time:"10:00",return_time:returnTime}) });
      export const seedNextTripodHandover = mutation({args:{itemId:v.id("items"),date:v.string()}, handler:(ctx,{itemId,date})=>
        ctx.db.insert("reservations",{created_at:Date.now(),status:"confirmed",account_slug:"dbcinema",
          hygglo_order_id:"synthetic-next-tripod",start_date:date,end_date:date,pickup_time:"17:00",
          pickup_time_provenance:{source:"agreed_chat",date,time:"17:00",confirmedAt:1},
          resolved_items:[{item_id:itemId,item_name_canonical:"Small rig tripod",confidence:1,qty:2}]}) });
      export const seedEarlierTripodConflict = mutation({args:{itemId:v.id("items"),date:v.string()}, handler:async (ctx,{itemId,date})=>{
        for(let index=0;index<3;index++) await ctx.db.insert("reservations",{created_at:Date.now(),status:"confirmed",account_slug:"dbcinema",
          hygglo_order_id:"synthetic-prior-tripod-"+index,start_date:date,end_date:date,return_time:"11:00",
          return_time_provenance:{source:"agreed_chat",date,time:"11:00",confirmedAt:1},
          resolved_items:[{item_id:itemId,item_name_canonical:"Fixture tripod",confidence:1,qty:1}]});
      }});
    ` : '';
    fs.writeFileSync(fixturePath, source.slice(0, catalogueFixture).replace('import { componentReplacementInventoryFingerprint } from "./lib/componentReplacementEvidence";\n', '') + seedTagOrdering + currentCatalogue);
  }
  if (name === 'manager' && catalogueTagOrdering) {
    const transportPath = path.join(dir,'convex','hygglo_products.ts');
    const source = fs.readFileSync(transportPath,'utf8');
    const transport = 'const response = await fetch(url, {';
    assert.equal(source.split(transport).length,2,'Expected one Manager marketing send');
    fs.writeFileSync(transportPath,source.replace(transport,'const response = await fetch(process.env.SYNTHETIC_MARKETING_ENDPOINT!, {'));
  }
  if (name === 'manager' && catalogueLegacy) {
    // Reproduce the earlier allowlist's missing evidence/identity fields while preserving authentication.
    const handlerPath = path.join(dir, 'convex', 'http.ts');
    const source = fs.readFileSync(handlerPath, 'utf8');
    const match = /      if \(path === "hygglo_products:list" \|\| path === "hygglo_products:catalogueForStorefront"\) \{[\s\S]+?(?=      if \(path === "items:listForReconcile")/;
    assert.equal(source.match(match)?.length, 1, 'Expected one current catalogue projection in the copied Manager route');
    const legacy = '      if (path === "hygglo_products:list" || path === "hygglo_products:catalogueForStorefront") return pick(row, ["productId", "name", "isPublished", "isMarketingOnly", "valuation", "minimumRentalDays", "prices", "images", "unavailableDates", "listings", "masterItemId", "stockMapping"]);\n';
    fs.writeFileSync(handlerPath, source.replace(match, legacy));
  }
  if (name === 'website') {
    fs.copyFileSync(path.join(__dirname, 'fixtures', 'cross-stock-bridge.ts.fixture'), path.join(dir, 'convex', 'sharedStockBridge.ts'));
    fs.copyFileSync(path.join(__dirname, 'fixtures', 'cross-stock-stripe.ts.fixture'), path.join(dir, 'convex', 'cross_stock_stripe.ts'));
    for (const name of ['rentalSwapPayments.ts', 'rentalExtensionPayments.ts', 'rentalAdditions.ts', ...(calendarOnly ? ['rentalDelivery.ts', 'checkout.ts'] : pairedCheckoutOnly ? ['checkout.ts', 'replacementStockReservationActions.ts'] : [])]) {
      const payments = path.join(dir, 'convex', name);
      const source = fs.readFileSync(payments, 'utf8');
      if (!source.includes('import Stripe from "stripe";')) throw Error('The synthetic payment adapter no longer matches the real payment handler.');
      let updated = source.replace('import Stripe from "stripe";', 'import Stripe from "./cross_stock_stripe";');
      if (name === 'rentalExtensionPayments.ts' || name === 'rentalAdditions.ts') {
        updated = updated.replace('managerUrl: process.env.RMV2_WEBHOOK_URL, secret: process.env.SHARED_STOCK_WEBSITE_SECRET,',
          'managerUrl: "https://synthetic.convex.site/dbcinema/booking-sync", secret: "synthetic-stock-secret-12345678901234567890", fetcher: (_url, init) => fetch(process.env.SYNTHETIC_STOCK_SITE!, init),');
        updated = updated.replace('url.protocol !== "https:" || !/^[a-z0-9-]+\\.convex\\.site$/.test(url.hostname) || url.port',
          'url.protocol !== "http:" || url.hostname !== "127.0.0.1"');
        if (!updated.includes('url.hostname !== "127.0.0.1"') || !updated.includes('fetcher: (_url, init)')) throw Error('Could not isolate equipment stock transport.');
      }
      fs.writeFileSync(payments, updated);
    }
    if (pairedCheckoutOnly) {
      fs.copyFileSync(path.join(__dirname, 'fixtures', 'cross-stock-paired-checkout.ts.fixture'), path.join(dir, 'convex', 'cross_stock_paired_checkout.ts'));
      const syncPath = path.join(dir, 'convex', 'sync.ts');
      const source = fs.readFileSync(syncPath, 'utf8');
      const target = 'new URL("/dbcinema/storefront-read", base).href';
      assert.equal(source.split(target).length, 2);
      fs.writeFileSync(syncPath, source.replace(target, 'process.env.SYNTHETIC_STOCK_READ_ENDPOINT!'));
      const pushPath = path.join(dir, 'convex', 'rmv2_webhook.ts');
      const push = fs.readFileSync(pushPath, 'utf8');
      assert.equal(push.split('const resp = await fetch(url, {').length, 2);
      fs.writeFileSync(pushPath, push.replace('const resp = await fetch(url, {', 'const resp = await fetch(process.env.SYNTHETIC_STOCK_SYNC_ENDPOINT!, {'));
    }
    if (calendarOnly) {
      const deliveryPath = path.join(dir, 'convex', 'delivery.ts');
      const deliverySource = fs.readFileSync(deliveryPath, 'utf8');
      const postcodeLookup = '`https://api.postcodes.io/postcodes/${encodeURIComponent(pc)}`';
      assert.equal(deliverySource.split(postcodeLookup).length, 2);
      fs.writeFileSync(deliveryPath, deliverySource.replace(postcodeLookup, '`${process.env.SYNTHETIC_PAYMENT_SITE}postcode/${encodeURIComponent(pc)}`'));
    }
    const syncQueue = path.join(dir, 'convex', 'lib', 'rmv2SyncQueue.ts');
    const syncSource = fs.readFileSync(syncQueue, 'utf8');
    const scheduledPush = 'await ctx.scheduler.runAfter(0, internal.rmv2_webhook.push, { bookingId });';
    if (!syncSource.includes(scheduledPush)) throw Error('The synthetic runtime fixture could not isolate automatic RMV2 scheduling.');
    // This integration test drives every delivery explicitly so its lost-response and race assertions are deterministic.
    fs.writeFileSync(syncQueue, syncSource.replace(scheduledPush, 'void 0; /* Manual delivery is controlled by the synthetic test transport. */'));
    const authorityPath = path.join(dir, 'convex', 'lib', 'rentalSwapAuthority.ts');
    const authoritySource = fs.readFileSync(authorityPath, 'utf8');
    const transportCheck = 'sharedStockTransportConfigured(process.env.RMV2_WEBHOOK_URL, process.env.SHARED_STOCK_WEBSITE_SECRET)';
    if (authoritySource.split(transportCheck).length !== 3) throw Error('The synthetic authority adapter no longer matches both transport checks.');
    fs.writeFileSync(authorityPath, authoritySource.replaceAll(transportCheck, '!!process.env.SYNTHETIC_STOCK_SITE'));
    if (catalogueOnly) {
      const syncPath = path.join(dir, 'convex', 'sync.ts');
      const source = fs.readFileSync(syncPath, 'utf8');
      const transport = 'fetch(new URL("/dbcinema/storefront-read", base).href, {';
      assert.equal(source.split(transport).length, 2, 'Expected one Manager catalogue transport call');
      fs.writeFileSync(syncPath, source.replace(transport, 'fetch(process.env.SYNTHETIC_CATALOGUE_ENDPOINT!, {'));
    }
    if (noHandoverOnly) {
      const diditPath = path.join(dir, 'convex', 'didit.ts');
      const didit = fs.readFileSync(diditPath, 'utf8');
      const endpoint = 'const sessionApi = "https://verification.didit.me/v3/session/";';
      assert(didit.includes(endpoint));
      fs.writeFileSync(diditPath, didit.replace(endpoint, 'const sessionApi = process.env.SYNTHETIC_DIDIT_ENDPOINT!;'));
    }
    if (dateTransferOnly) {
      const operationsPath = path.join(dir, 'convex', 'rentalOperations.ts');
      const source = fs.readFileSync(operationsPath, 'utf8');
      const transport = 'const response = await fetch(config.url, {';
      const schedule = /await ctx\.scheduler\.runAfter\([^\n]*rentalOperations\.processDateStockTransfer[^\n]*;/g;
      if (source.split(transport).length !== 2 || !source.match(schedule)?.length) throw Error('Cannot isolate date-transfer transport and scheduling.');
      fs.writeFileSync(operationsPath, source.replace(transport, 'const response = await fetch(process.env.SYNTHETIC_DATE_TRANSFER_PROXY!, {')
        .replace(schedule, 'void 0;'));
    }
  }
  fs.rmSync(path.join(dir, 'convex', 'crons.ts'), { force: true });
  console.log(`RUNTIME ${name}: adapted-source-sha256=${digestEntries(dir, sourceEntries)}; dependency-content=unverified`);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_AGENT_MODE: 'anonymous', XDG_CONFIG_HOME: path.join(dir, 'config'), ...(offline ? {NODE_OPTIONS: `--require=${offlinePreload}`, npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false'} : {}) };
  if (offline && process.env.SYNTHETIC_NPM_CACHE) env.npm_config_cache = path.resolve(process.env.SYNTHETIC_NPM_CACHE);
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
  const recoveryRequest = { operation:'reserveRecoveryFirstImport', args: {
    bookingId, bookingRevision:recorded.revision, warningRevision:recorded.warningRevision, warningFingerprint:recorded.warningFingerprint,
    evidenceFingerprint:recorded.evidenceFingerprint, basisFingerprint:recorded.basisFingerprint, managerEpoch:recorded.managerEpoch,
    items:windows.map(([itemId,start,end,quantity])=>({itemId,start,returnAt:end-3600000,quantity})),
  } };
  const sendRecovery = request => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:send'), { request, site:managerBackend.site, loseResponse:false });
  const replay = await sendRecovery(recoveryRequest);
  assert.equal(replay.status,'confirmed','The complete recorded request can reach the same Manager claim again');
  assert.equal(replay.result.replayed,true);
  const changedEvidence = { ...recoveryRequest, args: { ...recoveryRequest.args, evidenceFingerprint:'c'.repeat(64) } };
  assert.equal((await sendRecovery(changedEvidence)).status,'unknown','Changing only the evidence fingerprint cannot reuse the held Manager claim');
  const claims=(await managerBackend.client.query(inspect,{})).claims.filter(row=>row.booking_id===bookingId);
  assert.equal(claims.length,1);assert.equal(claims[0].holdsStock,true);
  console.log('PASS actual first-import recovery orchestration: lost response replays one held Manager claim and records one site receipt without authorizing release.');
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:approveFirstImport'),fixture);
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

async function readManagerStock(managerBackend) {
  const endpoint = new URL('/dbcinema/storefront-read', managerBackend.site);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'x-dbcinema-sync-token': 'synthetic-sync-secret' },
    body: JSON.stringify({ path: 'items:sharedStockForStorefront', args: {} }),
  });
  assert.equal(response.status, 200);
  const { value: [snapshot] } = await response.json();
  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.turnaroundBufferMinutes, 60);
  // The ordinary paid-hold mode runs without the optional quarantine
  // contract. Recovery qualification exercises its epoch separately.
  if (snapshot.stockReviewEpoch !== undefined) assert.ok(Number.isSafeInteger(snapshot.stockReviewEpoch) && snapshot.stockReviewEpoch >= 0);
  assert.ok(Number.isSafeInteger(snapshot.checkedAt) && snapshot.checkedAt > 0);
  assert.ok(Array.isArray(snapshot.units));
  return snapshot;
}

async function runPaidPendingTransition(managerBackend,seed,inspect,call,start,returnAt) {
  const pendingItem = await managerBackend.client.mutation(seed, {});
  const transitionBookingId = 'synthetic-paid-pending-transition';
  const pendingLines = [{ itemId: pendingItem, start, returnAt, quantity: 1 }];
  const pendingRequest = { operation: 'acquirePaidBooking', args: { requestId: `booking_${transitionBookingId}`, bookingId: transitionBookingId, bookingRevision: 1, verificationState: 'pending', paymentEvidence: { status: 'succeeded', paymentIntentId: 'pi_synthetic_pending', paidAt: start }, items: pendingLines } };
  const pendingClaim = await call(pendingRequest);
  assert.equal(pendingClaim.status, 'confirmed');
  assert.equal(pendingClaim.result.holdsStock, true);
  const exportedWindows = async () => (await readManagerStock(managerBackend)).units.find(unit => unit.masterItemId === pendingItem).windows;
  const wireWindow = { rmv2ItemId: pendingItem, reservationId:"paid_pending_site_reservation", inventoryUnitId:"paid_pending_site_inventory",
    qty: 1, start, end: returnAt + 3600000, endExclusive: true, stockWindowVersion: 2, turnaroundBufferMinutes: 60 };
  assert.deepEqual(await exportedWindows(), [{ start, end: wireWindow.end, qty: 1 }], 'An unsynchronised paid claim still reserves stock in the public-facing projection');
  const pendingMirror = {
    id: transitionBookingId, revision: 1, status: 'pending_verification', start, end: returnAt,
    checkoutPaidAt: start, paymentEvidence:pendingRequest.args.paymentEvidence,
    verification: { version:1, provider:"didit", status:"required", checks:{identity:"waiting",selfie:"waiting",address:"waiting"},
      accountId:null, sessionId:null, updatedAt:start, securityReady:false, archiveReady:false,
      requiresDroneLicence:false, droneLicenceStatus:"not_required", documentsApproved:false, approved:false },
    lineItems: [], physicalReservations: [wireWindow],
  };
  const importBooking = makeFunctionReference('cross_stock_fixture:convert');
  assert.equal((await managerBackend.client.action(importBooking, { booking: pendingMirror })).receipts[0].outcome, 'applied');
  assert.deepEqual(await exportedWindows(), [{ start, end:wireWindow.end, qty:1 }],
    'The public-facing projection still has only the Manager hold until the confirmation receipt converts it');
  const pendingAcquire = { operation: 'acquire', args: { requestId: `booking_${transitionBookingId}`, items: pendingLines } };
  const approvedClaim = await call(pendingAcquire);
  assert.equal(approvedClaim.status, 'confirmed');
  assert.equal(approvedClaim.result.state, 'execution_started');
  assert.equal(approvedClaim.result.fingerprint, pendingClaim.result.fingerprint);
  assert.equal((await call({ operation: 'acquire', args: { ...pendingAcquire.args, items: [{ ...pendingLines[0], quantity: 2 }] } })).status, 'unknown');
  assert.equal((await call({ operation: 'beginExecution', args: { id: `booking_${transitionBookingId}`, fingerprint: pendingClaim.result.fingerprint, executionKey: `booking_execution_${transitionBookingId}` } })).status, 'confirmed');
  assert.equal((await call({ operation: 'acquire', args: { requestId: 'pending-competing-booking', items: pendingLines } })).status, 'capacity_conflict');
  const stockReceipt = { kind: 'booking_confirmation', bookingId: transitionBookingId, bookingRevision: 1,
    managerRequestId: `booking_${transitionBookingId}`, fingerprint: pendingClaim.result.fingerprint,
    executionKey: `booking_execution_${transitionBookingId}`, appliedAt: start, windows: [{
      managerItemId:pendingItem, reservationId:wireWindow.reservationId, inventoryUnitId:wireWindow.inventoryUnitId,
      start, end:wireWindow.end, quantity:1, endExclusive:true, turnaroundBufferMinutes:60,
    }] };
  const confirmedBooking = {
    id: transitionBookingId, revision: 2, status: 'confirmed', start, end: returnAt,
    checkoutPaidAt: start, paidConfirmedAt: start, paymentEvidence:pendingRequest.args.paymentEvidence,
    verification: {
      version: 1, provider: 'didit', status: 'verified',
      checks: { identity: 'approved', selfie: 'approved', address: 'approved' },
      accountId: 'synthetic-paid-pending-account', sessionId: 'synthetic-paid-pending-didit',
      updatedAt: start, securityReady: true, archiveReady: true, requiresDroneLicence: false,
      droneLicenceStatus: 'not_required', documentsApproved: true, approved: true,
    },
    lineItems: [], physicalReservations: [wireWindow],
    stockApplicationReceipt: stockReceipt,
  };
  const wrongReceipt = { ...stockReceipt, windows:[{ ...stockReceipt.windows[0], inventoryUnitId:"different_inventory" }] };
  const rejected = await managerBackend.client.action(importBooking, { booking:{ ...confirmedBooking, stockApplicationReceipt:wrongReceipt } });
  assert.equal(rejected.receipts[0].reason,"stock_reconciliation_needs_review");
  assert.deepEqual(await exportedWindows(), [{ start, end:wireWindow.end, qty:1 }]);
  const mirrored = await managerBackend.client.action(importBooking, { booking: confirmedBooking });
  assert.equal(mirrored.receipts[0].outcome, 'applied');
  assert.equal(mirrored.receipts[0].stockAcknowledgement?.fingerprint, pendingClaim.result.fingerprint,
    'Rental Manager must acknowledge the exact stock claim before this transition qualifies');
  const replay = await managerBackend.client.action(importBooking, { booking: confirmedBooking });
  assert.equal(replay.receipts[0].outcome, 'unchanged');
  assert.deepEqual(replay.receipts[0].stockAcknowledgement, mirrored.receipts[0].stockAcknowledgement,
    'Replaying a lost acknowledgement returns the same proof');
  const state = await managerBackend.client.query(inspect, {});
  assert.equal(state.reservations.filter(row => row.hygglo_order_id === transitionBookingId && !row.is_obsolete).length, 1);
  const converted = state.claims.filter(row => row.requestId === `booking_${transitionBookingId}`);
  assert.equal(converted.length, 1);
  assert.equal(converted[0].state, 'converted');
  assert.equal(converted[0].holdsStock, false);
  assert.deepEqual(await exportedWindows(), [], 'The confirmed website copy is also excluded from its own upstream snapshot');
  assert.equal((await call({ operation: 'acquire', args: { requestId: 'pending-competing-after-conversion', items: pendingLines } })).status, 'capacity_conflict');
  console.log('PASS synthetic paid-pending to confirmed Manager transition: transport replay preserves one claim, rejects changed units, and converts only against the exact mirror.');
  const { stockApplicationReceipt: _oldReceipt, ...confirmedFields } = confirmedBooking;
  const cancelledBooking = { ...confirmedFields, revision: 3, status: 'cancelled', physicalReservations: [] };
  const cancelled = await managerBackend.client.action(importBooking, { booking: cancelledBooking });
  assert.equal(cancelled.receipts[0].outcome, 'applied');
  const releaseRequest = { operation: 'releaseBooking', args: {
    bookingId: transitionBookingId, bookingRevision: 3,
    eventId: `booking_${transitionBookingId}_3_booking_cancelled`, reason: 'booking_cancelled',
  } };
  assert.equal((await call(releaseRequest)).status, 'confirmed', 'Manager acknowledges the terminal stock release');
  assert.equal((await call(releaseRequest)).status, 'confirmed', 'Replaying a terminal release is safe');
  const lateConfirmation = await managerBackend.client.action(importBooking, { booking: confirmedBooking });
  assert.equal(lateConfirmation.receipts[0].outcome, 'stale');
  const finalState = await managerBackend.client.query(inspect, {});
  assert(finalState.reservations.some(row => row.hygglo_order_id === transitionBookingId && row.status === 'cancelled'));
  assert.equal((await call({ operation: 'acquire', args: { requestId: 'pending-competing-after-cancellation', items: pendingLines } })).status, 'confirmed',
    'A newer cancellation makes the item bookable again even after a delayed confirmation');
  console.log('PASS paired Manager cancellation: release replay and a delayed confirmation preserve available stock.');
}

async function runPaidPendingCancellation(siteBackend, managerBackend, seed, inspect, call, renderOnly = false) {
  for (const [key, value] of [
    ['RMV2_WEBHOOK_URL', managerBackend.site.replace('/shared-stock', '/booking-sync')],
    ['RMV2_WEBHOOK_SECRET', 'synthetic-sync-secret'],
    ['RMV2_OUTBOUND_ENABLED', 'true'],
  ]) await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  const itemId = await managerBackend.client.mutation(seed, {});
  const rental = await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:seedPaidPendingCancellation'), { managerItemId: itemId });
  const booking = { bookingId: rental.bookingId };
  const project = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const deliver = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const cart = async () => (await siteBackend.client.query(makeFunctionReference('availability:forCart'), { items: [rental.item] }))[rental.item.listingId];
  const acquire = requestId => call({ operation: 'acquire', args: {
    requestId, items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  const pending = await project();
  assert.equal(pending.status, 'pending_verification');
  assert.equal((await cart()).ok, false);
  const deliveredPending = await deliver();
  assert.equal(deliveredPending.ok, true, JSON.stringify(deliveredPending));
  assert.equal((await acquire('paid-pending-cancel-before')).status, 'capacity_conflict');
  const before = await managerBackend.client.query(inspect, {});
  const pendingStock = before.claims.find(row => row.booking_id === rental.bookingId);
  assert.equal(pendingStock?.holdsStock, true);

  const pendingMirror = before.reservations.find(row => row.hygglo_order_id === rental.bookingId);
  assert.ok(pendingMirror);
  const date = pending.lineItems[0].pickupDate ?? new Date(rental.start).toISOString().slice(0, 10);
  const dashboard = await managerBackend.client.query(makeFunctionReference('dashboard:getStatsDrawerData'), { accountSlug: 'dbcinema_web', _bypassMv: true });
  const pendingRow = dashboard.active.rentals.find(row => row.calendar_reservation_id === pendingMirror._id);
  assert.equal(pendingRow?.kind, 'pending', 'Active Rentals distinguishes paid pending verification');
  const filter = { accountSlug: 'dbcinema_web' };
  const strip = () => managerBackend.client.query(makeFunctionReference('calendar:getCalendarStrip'), { ...filter, startDate: date, days: 7 });
  const [firstDay] = await strip();
  const calendarChip = firstDay.pending.find(row => row.reservationId === pendingMirror._id);
  assert.ok(calendarChip, 'The same booking is separately visible in the live calendar');
  assert.equal(calendarChip.items[0].imageUrl, 'https://dbcinemarentals.com/synthetic/paid-pending-camera.jpg');
  assert.ok(![...firstDay.pickups, ...firstDay.returns, ...firstDay.away].some(row => row.reservationId === pendingMirror._id), 'Pending stock never creates an actionable handover');
  const gantt = await managerBackend.client.query(makeFunctionReference('calendar:getGanttWeek'), { ...filter, weekStartIso: date });
  const candidates = gantt.items.flatMap(row => row.blocks);
  const pendingBlocks = candidates.filter(block => block.reservation_id === pendingMirror._id);
  assert.equal(pendingBlocks.length, 1, JSON.stringify({ date, reservationId: pendingMirror._id, candidateIds: candidates.map(block => block.reservation_id) }));
  const [pendingBlock] = pendingBlocks;
  assert.equal(pendingBlock.pending_verification, true);
  assert.equal(pendingBlock.progress_percent, null);
  assert.deepEqual(pendingBlock.set_tiles.map(tile => tile.image_url), [calendarChip.items[0].imageUrl]);
  const weekly = await managerBackend.client.query(makeFunctionReference('calendar:getWeeklyCalendar'), { ...filter, weekStartDate: date });
  assert.equal(weekly.days[0].reservations.find(row => row.reservationId === pendingMirror._id)?.dayType, 'pending');
  console.log('PASS paired pending calendar and Active Rentals: exact listing image, distinct verification state, and no pickup/return or progress.');
  if (renderOnly) {
    for (const [key, value] of [
      ['DBCINEMA_CONVEX_URL', siteBackend.site.replace(/:(\d+)\/dbcinema\/shared-stock$/, (_, port) => `:${Number(port) - 1}`)],
      ['DBCINEMA_ADMIN_TOKEN', 'synthetic-test-admin-only'],
    ]) await run(managerBackend.cli, ['env', 'set', key, value], { cwd: managerBackend.dir, env: managerBackend.env });
    const reservationId = pendingMirror._id;
    const ownerRefresh = makeFunctionReference('websiteVerification:refresh');
    await assert.rejects(managerBackend.client.action(ownerRefresh, { reservationId }), /OWNER_AUTH_REQUIRED/);
    const refresh = makeFunctionReference('cross_stock_fixture:refreshBoundVerification');
    assert.deepEqual(await managerBackend.client.action(refresh, { reservationId }), { ok: true, revision: pending.revision });
    assert.deepEqual(await managerBackend.client.action(refresh, { reservationId }), { ok: true, revision: pending.revision });
    console.log('PASS paired Manager verification refresh: owner gate enforced, exact bound website revision acknowledged on repeat.');

    const ownerContext = makeFunctionReference('websiteVerification:context');
    await assert.rejects(managerBackend.client.query(ownerContext, { reservationId }), /OWNER_AUTH_REQUIRED/);
    const readMirror = async () => (await managerBackend.client.query(inspect, {})).reservations.find(row => row._id === reservationId);
    const refer = makeFunctionReference('cross_stock_fixture:referPaidPendingVerification');
    assert.equal(await siteBackend.client.action(refer, booking), true);
    const underReview = await project();
    assert.equal(underReview.verification.status, 'manual_review');
    assert.equal((await deliver()).ok, true);
    const reviewMirror = await readMirror();
    assert.equal(reviewMirror.hygglo_order_id, rental.bookingId);
    assert.equal(reviewMirror.site_revision, underReview.revision);
    assert.equal(reviewMirror.site_verification.status, 'manual_review');
    assert.equal(reviewMirror.site_verification.provider, 'didit');
    assert.equal(reviewMirror.booking_status, 'pending_verification');

    const decline = makeFunctionReference('cross_stock_fixture:declinePaidPendingVerification');
    assert.equal(await siteBackend.client.action(decline, booking), true);
    assert.equal((await deliver()).ok, true);
    assert.equal((await readMirror()).site_verification.status, 'rejected');
    assert.equal((await managerBackend.client.query(inspect, {})).claims.find(row => row.booking_id === rental.bookingId)?.holdsStock, true);
    console.log('PASS paired Manager verification review: current Didit referral and decline mirror to the exact rental; no unauthenticated owner context or premature stock release.');
    return;
  }

  const decline = makeFunctionReference('cross_stock_fixture:declinePaidPendingVerification');
  assert.equal(await siteBackend.client.action(decline, booking), true);
  const declined = await project();
  assert.equal(declined.status, 'pending_verification');
  assert.equal(declined.verification.status, 'rejected');
  assert.equal((await cart()).ok, false);
  const deliveredDecline = await deliver();
  assert.equal(deliveredDecline.ok, true, JSON.stringify(deliveredDecline));
  assert.equal((await acquire('paid-pending-cancel-after-decline')).status, 'capacity_conflict');
  assert.equal((await siteBackend.client.action(decline, booking)), true, 'A duplicate provider decision is acknowledged');
  const afterDecline = await managerBackend.client.query(inspect, {});
  const declinedClaims = afterDecline.claims.filter(row => row.booking_id === rental.bookingId);
  assert.equal(declinedClaims.length, 1);
  assert.equal(declinedClaims[0]._id, pendingStock._id);
  assert.equal(declinedClaims[0].holdsStock, true);
  assert.equal((await project()).revision, declined.revision, 'Duplicate provider decisions do not issue a new stock projection');
  console.log('PASS paired paid-pending decline: both systems keep the same paid stock window and a replay does not duplicate the claim.');

  const cancelled = await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:finalizePaidPendingCancellation'), booking);
  assert.equal(cancelled.ok, true);
  assert.equal((await project()).status, 'cancelled');
  assert.equal((await cart()).ok, true);
  assert.equal((await acquire('paid-pending-cancel-before-delivery')).status, 'capacity_conflict');
  const deliveredCancellation = await deliver();
  assert.equal(deliveredCancellation.ok, true, JSON.stringify(deliveredCancellation));
  const latePending = await managerBackend.client.action(makeFunctionReference('cross_stock_fixture:convert'), { booking: declined });
  assert.equal(latePending.receipts[0].outcome, 'stale');
  const after = await managerBackend.client.query(inspect, {});
  assert.equal(after.claims.find(row => row.booking_id === rental.bookingId)?.holdsStock, false);
  assert.equal(after.reservations.filter(row => row.hygglo_order_id === rental.bookingId && row.status !== 'cancelled').length, 0);
  assert.ok(!(await strip()).some(day => day.pending.some(row => row.reservationId === pendingMirror._id)), 'Cancellation removes the pending calendar row');
  assert.equal((await acquire('paid-pending-cancel-after')).status, 'confirmed');
  console.log('PASS paired paid-pending cancellation: terminal website cancellation releases the physical window in both stores and a delayed pending projection cannot reserve it again.');
}

async function runPaidPendingApproval(siteBackend, managerBackend, seed, inspect, call, { substituted = false, accountCredit = false } = {}) {
  if (substituted) for (const [key, value] of [
    ['RMV2_WEBHOOK_URL', managerBackend.site.replace('/shared-stock', '/booking-sync')],
    ['RMV2_WEBHOOK_SECRET', 'synthetic-sync-secret'], ['RMV2_OUTBOUND_ENABLED', 'true'],
  ]) await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  const itemId = await managerBackend.client.mutation(seed, {});
  const rental = await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:seedPaidPendingCancellation'), {
    managerItemId: itemId, approvalCase: true, substituted, accountCredit,
  });
  const booking = { bookingId: rental.bookingId };
  const confirmArgs = { ...booking, sessionId: rental.sessionId, ...(rental.paymentIntentId ? { paymentIntentId: rental.paymentIntentId } : {}), checkedAt: rental.checkedAt };
  const websiteState = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectPendingStockConfirmation'), booking);
  const project = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const deliver = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const progress = advanceRevisionAfterCheck => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:progressPendingStockConfirmation'), {
    ...confirmArgs, ...(advanceRevisionAfterCheck ? { advanceRevisionAfterCheck } : {}),
  });
  const approve = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:approvePaidPendingVerification'), booking);
  const relevantClaims = async () => (await managerBackend.client.query(inspect, {})).claims.filter(row => row.booking_id === rental.bookingId);
  const acquire = phase => call({ operation: 'acquire', args: {
    requestId: `${rental.bookingId}-${phase}`, items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  const readCredit = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectPendingCredit'), { creditId: rental.creditId });
  if (accountCredit) {
    const pending = await project();
    assert.equal(pending.paymentEvidence.status, 'no_payment_required');
    assert.equal(pending.paymentEvidence.checkoutSessionId, rental.sessionId);
    assert.equal(pending.paymentEvidence.paymentIntentId, undefined);
    assert.equal(pending.status, 'pending_verification');
    assert.equal((await readCredit()).remaining, 25);
    assert.equal((await siteBackend.client.query(makeFunctionReference('availability:forCart'), { items: [rental.item] }))[rental.item.listingId]?.ok, false);
  }
  const initialDelivery = await deliver();
  assert.equal(initialDelivery.ok, true, JSON.stringify(initialDelivery));
  assert.equal((await progress()).phase, 'unready', 'Payment and a Manager hold alone cannot confirm a rental');
  const initial = await websiteState();
  assert.equal(initial.reservations.length, 1);
  assert.equal(initial.localClaim, null);
  assert.equal(initial.reservations[0].status, 'hold');
  assert.equal(initial.reservations[0].holdExpiresAt, undefined);
  const initialClaim = (await relevantClaims())[0];
  assert.equal(initialClaim?.holdsStock, true);
  if (accountCredit) {
    const manager = await managerBackend.client.query(inspect, {});
    assert.equal(manager.reservations.find(row => row.hygglo_order_id === rental.bookingId)?.booking_status, 'pending_verification');
    assert.equal((await acquire('credit-pending')).status, 'capacity_conflict');
    assert.equal(initial.confirmationEmails.length, 0);
  }

  assert.equal(await approve(), true);
  if (accountCredit) {
    const badProof = await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:progressPendingStockConfirmation'), {
      ...confirmArgs, paymentIntentId: 'pi_unrelated_credit_funded',
    });
    assert.equal(badProof.phase, 'unready');
    assert.equal((await readCredit()).remaining, 25);
  }
  const external = await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'), {
    itemId, date: new Date(rental.start).toISOString().slice(0, 10),
  });
  const blocked = await progress();
  assert.equal(blocked.phase, 'capacity_conflict', JSON.stringify(blocked));
  const whileBlocked = await websiteState();
  assert.equal(whileBlocked.booking.status, 'pending_verification');
  assert.equal(whileBlocked.booking.paidConfirmedAt, undefined);
  assert.equal(whileBlocked.reservations[0]._id, initial.reservations[0]._id);
  assert.equal((await relevantClaims())[0].holdsStock, true);
  if (accountCredit) assert.equal((await readCredit()).remaining, 25);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'), { reservationId: external });

  if (substituted) {
    const revisionRace = await progress(true).then(value => ({ value }), error => ({ message: String(error) }));
    assert.match(revisionRace.message ?? `Stock phase: ${revisionRace.value?.phase}`, /Rental Manager stock needs a current check/);
  } else await assert.rejects(progress(true), /Rental Manager stock needs a current check/);
  const changedRevision = await websiteState();
  assert.equal(changedRevision.booking.status, 'pending_verification');
  assert.equal(changedRevision.reservations[0]._id, initial.reservations[0]._id);
  const confirmed = await progress();
  assert.equal(confirmed.phase, 'confirmation', JSON.stringify(confirmed));
  if (substituted) {
    assert.equal(confirmed.result.awaitingVerification, true);
    const held = await websiteState();
    assert.equal(held.booking.checkoutSubstitutionStockPending, true);
    assert.equal(held.confirmationEmails.length, 0);
    assert.equal((await deliver()).ok, false, 'A substitute cannot publish confirmed stock before its verification archive and exact stock receipt');
    assert.equal((await relevantClaims())[0].holdsStock, true);
  }
  assert.equal((await project()).stockApplicationReceipt, undefined, 'Manager stock conversion waits for the verification archive');
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:seedPendingVerificationArchive'), booking);
  const projection = await project();
  assert.equal(projection.status, 'confirmed', JSON.stringify(confirmed));
  assert.equal(projection.stockApplicationReceipt.fingerprint, initialClaim.fingerprint);
  const delivery = await deliver();
  assert.equal(delivery.ok, true, JSON.stringify(delivery));
  const committed = await websiteState();
  if (substituted) {
    assert.equal(committed.booking.checkoutSubstitutionStockPending, undefined);
    assert.equal(committed.confirmationEmails.length, 1);
    assert(committed.localClaim.acknowledgedAt > 0);
    console.log('PASS paid substitution keeps the handover and email gated until the live paired stock receipt matches.');
  }
  assert.equal(committed.reservations.length, 1);
  assert.equal(committed.localClaim.state, 'applied');
  assert.equal(committed.reservations[0].status, 'confirmed');
  for (const field of ['inventoryUnitId', 'start', 'end', 'qty']) {
    assert.equal(committed.reservations[0][field], initial.reservations[0][field]);
  }
  const managerClaims = await relevantClaims();
  assert.equal(managerClaims.length, 1);
  assert.equal(managerClaims[0]._id, initialClaim._id);
  assert.equal(managerClaims[0].state, 'converted');
  assert.equal(managerClaims[0].holdsStock, false);
  assert.equal((await acquire('paid-approved-competing')).status, 'capacity_conflict');
  const replay = await managerBackend.client.action(makeFunctionReference('cross_stock_fixture:convert'), { booking: projection });
  assert.equal(replay.receipts[0].outcome, 'unchanged');
  assert.equal(replay.receipts[0].stockAcknowledgement.fingerprint, initialClaim.fingerprint);
  await approve();
  assert.equal((await websiteState()).reservations[0]._id, committed.reservations[0]._id);
  const manager = await managerBackend.client.query(inspect, {});
  assert.equal(manager.reservations.filter(row => row.hygglo_order_id === rental.bookingId && !row.is_obsolete).length, 1);
  if (accountCredit) {
    assert.equal(committed.booking.checkoutCreditState, 'spent');
    assert.equal(committed.booking.checkoutPaymentAmountPence, 0);
    assert.equal(committed.booking.stripePaymentIntentId, undefined);
    assert.deepEqual(projection.rentalRevenue, { version: 1, currency: 'GBP', complete: true, cashPence: 0, creditPence: 2000 });
    assert.equal((await readCredit()).remaining, 5);
    assert.equal(manager.reservations.find(row => row.hygglo_order_id === rental.bookingId)?.booking_status, 'confirmed');
    console.log('PASS paired credit-only checkout: no PaymentIntent, stock held before approval, £20 credit consumed once after conflict recovery, and one confirmed Manager mirror.');
    return;
  }
  console.log('PASS paired website paid-pending confirmation: a Manager-only conflict blocks approval completion; recovery preserves the original exact window and replay keeps one confirmed reservation.');
}

async function qualifyLatePendingApproval(siteBackend, managerBackend, seed, inspect, call) {
  const website = siteBackend.client, manager = managerBackend.client;
  const itemId = await manager.mutation(seed, { name: 'Paid camera awaiting a late approval' });
  const rental = await website.action(makeFunctionReference('cross_stock_fixture:seedPaidPendingCancellation'), {
    managerItemId: itemId, lateApproval: true,
  });
  const booking = { bookingId: rental.bookingId };
  const admin = { ...booking, token: 'synthetic-test-admin-only' };
  const state = () => website.query(makeFunctionReference('cross_stock_fixture:inspectPendingStockConfirmation'), booking);
  const projection = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const managerRows = async () => {
    const { claims, reservations } = await manager.query(inspect, {});
    return { claims: claims.filter(row => row.booking_id === rental.bookingId),
      mirror: reservations.find(row => row.hygglo_order_id === rental.bookingId) };
  };
  const probeStock = suffix => call({ operation: 'acquire', args: {
    requestId: 'late-pending-verification-' + suffix, items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  const progress = () => website.action(makeFunctionReference('cross_stock_fixture:progressPendingStockConfirmation'), {
    ...booking, sessionId: rental.sessionId, paymentIntentId: rental.paymentIntentId, checkedAt: rental.checkedAt,
  });
  const original = await state();
  const originalProjection = await projection();
  assert.equal(original.booking.checkoutPaymentAmountPence, 2000);
  assert.equal((await deliver()).ok, true);
  const published = await managerRows();
  assert.equal(published.mirror.booking_status, 'pending_verification');
  assert.equal(published.claims.length, 1);
  assert.equal(published.claims[0].holdsStock, true);
  assert.equal((await probeStock('before')).status, 'capacity_conflict');

  const occurredAt = rental.start + 2 * 3600000;
  const decision = makeFunctionReference('cross_stock_fixture:recordLatePendingApproval');
  const late = { ...booking, eventAt: occurredAt, eventId: 'paired-didit-approval-at-cutoff' };
  assert.equal(await website.action(decision, late), true);
  assert.equal(await website.action(decision, late), true);
  assert.equal((await progress()).phase, 'unready');
  const held = await state();
  assert.equal(held.booking.status, 'pending_verification');
  assert.equal(held.booking.verificationLateBlockedDecisionAt, occurredAt);
  assert.equal(held.booking.idVerifyStatus, original.booking.idVerifyStatus);
  assert.equal(held.localClaim, null);
  assert.equal(held.confirmationEmails.length, 0);
  assert.equal(held.verificationAlerts.filter(alert => alert.title === 'Didit approved after cutoff' && !alert.read).length, 1);
  assert.deepEqual(held.reservations, original.reservations);
  assert.equal((await projection()).revision, originalProjection.revision);
  assert.equal((await probeStock('blocked')).status, 'capacity_conflict');

  const activate = makeFunctionReference('bookings:adminSetStatus');
  await assert.rejects(website.mutation(activate, { ...admin, status: 'active' }), /verification must be approved/i);
  const allow = makeFunctionReference('bookings:adminAllowLateVerification');
  const override = { ...admin, reason: 'Reviewed the late provider result and the missed pickup.' };
  await assert.rejects(website.mutation(allow, { ...override, token: rental.renterToken }), /unauthorized/i);
  assert.deepEqual(await website.mutation(allow, override), { allowed: true, alreadyAllowed: false });
  assert.deepEqual(await website.mutation(allow, override), { allowed: true, alreadyAllowed: true });
  assert.equal(await website.action(decision, { ...late, eventId: 'paired-reconciled-didit-result', eventAt: occurredAt + 1 }), true);
  const reviewed = await state();
  assert.equal(reviewed.booking.idVerifyStatus, 'verified');
  assert.equal(reviewed.booking.verificationLateBlockedAt, undefined);
  assert.equal(reviewed.verificationAlerts.filter(alert => alert.title === 'Didit approved after cutoff' && !alert.read).length, 0);
  const result = await progress();
  assert.equal(result.phase, 'confirmation', JSON.stringify(result));
  assert.equal(result.result.awaitingDateCorrection, true);
  const needsDate = await state();
  assert.equal(needsDate.booking.status, 'pending_verification');
  assert.equal(needsDate.booking.paidConfirmedAt, undefined);
  assert.equal(needsDate.booking.verificationConfirmationIssue, 'rental_window_expired');
  assert.equal(needsDate.confirmationEmails.length, 0);
  assert.deepEqual(needsDate.reservations, original.reservations);
  assert.equal((await projection()).paymentEvidence.paymentIntentId, rental.paymentIntentId);
  assert.equal((await projection()).stockApplicationReceipt, undefined);
  await assert.rejects(website.mutation(activate, { ...admin, status: 'active' }), /verification must be approved/i);
  assert.equal((await deliver()).ok, true);
  const unchanged = await managerRows();
  assert.equal(unchanged.mirror.booking_status, 'pending_verification');
  assert.deepEqual(unchanged.mirror.site_item_windows, published.mirror.site_item_windows);
  assert.equal(unchanged.claims.length, 1);
  assert.equal(unchanged.claims[0]._id, published.claims[0]._id);
  assert.equal(unchanged.claims[0].holdsStock, true);
  assert.equal((await probeStock('date-correction-required')).status, 'capacity_conflict');
  console.log('PASS paired late verification: cutoff blocks handover, staff override admits only the provider decision, and an elapsed pickup keeps the exact paid stock pending with no confirmation email.');
}

async function runActiveReturn(siteBackend, managerBackend, seed, inspect, call) {
  const kits = [
    { title: 'Synthetic camera kit with cage', image: 'https://dbcinemarentals.com/synthetic/active-return-kit-0.jpg' },
    { title: 'Synthetic lens kit with filter', image: 'https://dbcinemarentals.com/synthetic/active-return-kit-1.jpg' },
  ];
  const managerItems = [];
  for (const [index, kit] of kits.entries()) {
    managerItems.push(await managerBackend.client.mutation(seed, {
      name: `Synthetic master component ${index}`, image: `https://synthetic.invalid/physical-${index}.jpg`,
    }));
  }
  const rental = await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:seedActiveReturn'), { managerItems, qualifyRenterReceipt: calendarOnly });
  const booking = { bookingId: rental.bookingId };
  const project = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const deliver = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const readManager = async () => (await managerBackend.client.query(inspect, {})).reservations.filter(row => row.hygglo_order_id === rental.bookingId && !row.is_obsolete);
  const readWebsite = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectPendingStockConfirmation'), booking);
  const websiteStock = () => siteBackend.client.query(makeFunctionReference('availability:forCart'), { items: rental.demand });
  const active = await project();
  assert.equal(active.status, 'active');
  assert.equal(active.returnReceipt, undefined);
  assert.deepEqual(active.lineItems.map(line => ({ title: line.title, image: line.imageUrl })), kits);
  const probeStock = (phase, windows) => call({ operation: 'acquire', args: {
    requestId: `active-return-stock-${phase}`,
    items: windows.map(row => ({ itemId: row.rmv2ItemId, start: row.start, returnAt: row.end - 3600000, quantity: row.qty })),
  } });
  const imported = await deliver();
  assert.equal(imported.ok, true, JSON.stringify(imported));
  const expectedItems = kits.map(({ title, image }) => ({ name: title, image_url: image, qty: 1, type: 'listing' }));
  const [before] = await readManager();
  assert.equal(before.status, 'confirmed');
  assert.equal(before.order_step, 'DELIVERED', 'Manager represents an active rental as confirmed with a delivered order step');
  assert.deepEqual(before.hygglo_items, expectedItems, 'Listing photos stay separate from the master component photos');
  const activeDashboard = () => managerBackend.client.query(makeFunctionReference('dashboard:getStatsDrawerData'), { accountSlug: 'dbcinema_web', _bypassMv: true });
  const activeRow = (await activeDashboard()).active.rentals.find(row => row.calendar_reservation_id === before._id);
  assert(activeRow, 'The actual Manager dashboard lists the handed-over booking');
  assert.deepEqual(activeRow.item_image_tiles.map(tile => ({ title: tile.name, image: tile.image_url })), kits);
  const date = new Date(rental.demand[0].start).toISOString().slice(0, 10);
  const calendar = await managerBackend.client.query(makeFunctionReference('calendar:getGanttWeek'), {
    accountSlug: 'dbcinema_web', weekStartIso: date,
  });
  const blocks = calendar.items.flatMap(row => row.blocks.filter(block => block.reservation_id === before._id));
  assert.equal(blocks.length, kits.length, 'Each underlying physical component has one exact-period block');
  assert.equal(new Set(blocks.map(block => block.logical_group_id)).size, 1, 'The display groups both components into their shared booking period');
  for (const block of blocks) {
    assert.deepEqual(block.set_tiles.map(tile => ({ title: tile.name, image: tile.image_url })), kits);
    assert.equal(new Set(block.set_tiles.map(tile => tile.listing_key)).size, kits.length);
  }
  assert.equal(before.site_item_windows.length, kits.length);
  if (calendarOnly) {
    // Exercise a long website projection through the same Manager receiver.
    // The true checkout and ordinary return below remain on their own fixture.
    const epoch = Math.floor(Date.now()/86400000)*86400000;
    const start = epoch - 44*86400000, finalDate = epoch + 4*86400000;
    const longBooking = { ...active, id:'synthetic-long-item-handover', revision:1, start, end:finalDate,
      physicalReservations:active.physicalReservations.map((row,index)=>({
        ...row, start:start+10*3600000, end:epoch+(index?4*86400000:0)+18*3600000,
        pickupDate:new Date(start).toISOString().slice(0,10), returnDate:new Date(index?finalDate:epoch).toISOString().slice(0,10),
        pickupTime:'10:00',returnTime:'17:00', endExclusive:true,stockWindowVersion:2,turnaroundBufferMinutes:60,
      })),
      lineItems:active.lineItems.map((row,index)=>({ ...row,start,end:index?finalDate:epoch,pickupTime:'10:00',returnTime:'17:00' })),
    };
    const convert = makeFunctionReference('cross_stock_fixture:convert');
    assert.equal((await managerBackend.client.action(convert,{booking:longBooking})).receipts[0].outcome,'applied');
    const next = await managerBackend.client.query(makeFunctionReference('dashboard:getNextRentals'),{accountSlug:'dbcinema_web',day:'today'});
    const due = next.unpairedReturns.filter(event=>event.reservation_id===longBooking.id);
    assert.deepEqual(due.map(event=>({time:event.return_time,items:event.item_tiles.map(item=>item.name)})),[{time:'17:00',items:[kits[0].title]}]);
    assert.deepEqual(next.pickups.filter(event=>event.reservation_id===longBooking.id),[]);
    assert.equal((await managerBackend.client.action(convert,{booking:{...longBooking,revision:2,status:'returned',physicalReservations:[]}})).receipts[0].outcome,'applied');
    console.log('PASS paired long website handover: a 44-day active rental still shows the exact listing due today without showing later kit.');



  }
  assert.equal((await probeStock('ongoing', active.physicalReservations)).status, 'capacity_conflict');
  const websiteBefore = await websiteStock();
  for (const line of rental.demand) assert.equal(websiteBefore[line.listingId]?.ok, false);
  const renterReceipt = rental.renterReceipt;
  const invoiceFor = token => siteBackend.client.query(makeFunctionReference('bookings:invoiceData'), { ...booking, token });
  if (calendarOnly) {
    assert.ok(renterReceipt?.renterToken);
    assert.equal((await invoiceFor(renterReceipt.renterToken)).returnStatement, null, 'The renter sees no return receipt while the kit is out');
  }

  const returnArgs = {
    ...booking, token: 'synthetic-test-admin-only', actualReturnedAt: Date.now(),
    chargeLate: false, inspection: rental.inspection, sendReviewRequest: false,
  };
  const completeReturn = () => siteBackend.client.action(makeFunctionReference('checkout:markReturned'), returnArgs);
  if (calendarOnly) {
    await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:freezeCleanReturn'), {
      ...booking, actualReturnedAt: returnArgs.actualReturnedAt, inspection: returnArgs.inspection,
    });
    const frozen = await readWebsite();
    assert.equal(frozen.booking.status, 'active', 'An action interruption after freezing still has occupied stock');
    assert(frozen.reservations.every(row => row.status === 'active'));
    await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:recoverCleanReturn'), booking);
    assert.equal((await readWebsite()).booking.status, 'returned', 'The zero-security worker completes the frozen website return');
    assert.ok((await invoiceFor(renterReceipt.renterToken)).returnStatement);
  }
  const returned = await completeReturn();
  assert.equal(returned.ok, true);
  assert.equal(returned.released, 0);
  const siteAfter = await readWebsite();
  assert.equal(siteAfter.booking.status, 'returned');
  assert.equal(siteAfter.reservations.length, kits.length);
  assert(siteAfter.reservations.every(row => row.status === 'returned'));
  const terminalProjection = await project();
  assert.deepEqual(terminalProjection.returnReceipt, { version: 1, at: returnArgs.actualReturnedAt, source: 'actual' });
  const terminalRevision = terminalProjection.revision;
  assert.equal((await completeReturn()).ok, true);
  assert.equal((await project()).revision, terminalRevision, 'A complete return retry keeps the original Manager stock release revision');
  const websiteAfter = await websiteStock();
  for (const line of rental.demand) assert.equal(websiteAfter[line.listingId]?.ok, true);
  assert.equal((await probeStock('before-sync', active.physicalReservations)).status, 'capacity_conflict');

  const delivered = await deliver();
  assert.equal(delivered.ok, true, JSON.stringify(delivered));
  assert.equal((await completeReturn()).ok, true);
  assert.equal((await project()).revision, terminalRevision, 'Retry after Manager acknowledgment still uses the original terminal revision');
  const replay = await managerBackend.client.action(makeFunctionReference('cross_stock_fixture:convert'), { booking: active });
  assert.equal(replay.receipts[0].outcome, 'stale');
  if (calendarOnly) {
    const terminal = await project();
    const eventId = `booking_${rental.bookingId}_${terminal.revision}_booking_returned`;
    const release = { operation: 'releaseBooking', args: {
      bookingId: rental.bookingId, bookingRevision: terminal.revision, eventId, reason: 'booking_returned', receiptVersion: 2,
    } };
    assert.equal((await call(release, true)).status, 'unknown', 'An interrupted response cannot prove release');
    const replayRelease = await call(release);
    assert.equal(replayRelease.status, 'confirmed');
    assert.deepEqual(replayRelease.result, { version: 2, ok: true, operation: 'releaseBooking', bookingId: rental.bookingId,
      bookingRevision: terminal.revision, eventId, outcome: 'released', reason: 'booking_returned', releasedClaims: 0, idempotent: true });
    const wrongReason = await call({ operation: 'releaseBooking', args: {
      bookingId: rental.bookingId, bookingRevision: terminal.revision, eventId, reason: 'booking_cancelled', receiptVersion: 2,
    } });
    assert.notEqual(wrongReason.status, 'confirmed');
    console.log('PASS paired ordinary return exact release receipt: lost-response replay preserves revision, event and reason.');
  }
  const managerAfter = await readManager();
  assert.equal(managerAfter.length, 1);
  assert.equal(managerAfter[0]._id, before._id);
  assert.equal(managerAfter[0].status, 'completed');
  assert.equal(managerAfter[0].return_at, returnArgs.actualReturnedAt, 'The same observed time makes it to Manager');
  assert.deepEqual(managerAfter[0].site_return_receipt, terminalProjection.returnReceipt);
  assert.equal(managerAfter[0].return_date, before.return_date, 'Keep the agreed return date separately');
  assert.notEqual(new Date(returnArgs.actualReturnedAt).toISOString().slice(0, 10), before.return_date, 'Fixture return is before the agreed day');
  assert.deepEqual(managerAfter[0].hygglo_items, expectedItems, 'Return history keeps both original listing photos');
  assert(!(await activeDashboard()).active.rentals.some(row => row.calendar_reservation_id === before._id), 'The completed rental leaves the Manager active dashboard');
  assert.equal((await probeStock('after-sync', active.physicalReservations)).status, 'confirmed');
  console.log('PASS paired website return: a clean return releases both physical reservations, keeps separate listing images, and a delayed active replay cannot restore stock.');
  if (calendarOnly) {
    const conversation = makeFunctionReference('rentalChat:getConversation');
    const renterContext = { ...booking, token: renterReceipt.renterToken };
    const renterView = await siteBackend.client.query(conversation, renterContext);
    assert.equal(renterView.status, 'returned');
    assert.equal(renterView.hasReturnStatement, true);
    const statement = (await invoiceFor(renterReceipt.renterToken)).returnStatement;
    assert.equal(statement.actualReturnedAt, returnArgs.actualReturnedAt);
    assert.deepEqual(statement.lineItems.map(line => line.title), kits.map(kit => kit.title));
    assert.equal(statement.customerEmail, renterReceipt.email);
    assert.equal(statement.securityRefunded, 0);
    assert.equal(statement.lateAssessed, 0);
    assert.equal(await invoiceFor(renterReceipt.unrelatedToken), null);
    assert.equal(await siteBackend.client.query(conversation, { ...booking, token: renterReceipt.unrelatedToken }), null);
    await assertRenterReturnPdf(siteBackend, rental.bookingId, renterReceipt, kits.map(kit => kit.title));
    const conversationPage = await siteBackend.client.query(makeFunctionReference('rentalChat:messages'), {
      ...renterContext, paginationOpts: { cursor: null, numItems: 25 },
    });
    assert.deepEqual(conversationPage.page.filter(row => row.meta?.kind === 'return_statement_ready').map(row => row.meta.issuedAt), [statement.issuedAt], 'Physical return, Manager acknowledgement and repeated submission yield one receipt message');
    console.log('PASS paired clean return receipt: exact returned kit, one owned chat receipt, and invoice access restricted to the renter after Manager releases stock.');
    const custodyItems = await Promise.all(kits.map((kit, index) => managerBackend.client.mutation(seed, {
      name:`Synthetic custody component ${index}`,image:kit.image,quantity:index === 0 ? 2 : 1,
    })));
    const custody = await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:seedActiveReturn'), {
      managerItems:custodyItems,exactCustody:true,
    });
    const exactProjection = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'),{bookingId:custody.bookingId});
    assert.deepEqual(exactProjection.itemHandover.map(item=>item.handedOver),[2,0]);
    assert.equal((await managerBackend.client.action(makeFunctionReference('cross_stock_fixture:convert'),{booking:exactProjection})).receipts[0].outcome,'applied');
    const nextDay = await managerBackend.client.query(makeFunctionReference('dashboard:getNextRentals'),{accountSlug:'dbcinema_web',day:'tomorrow'});
    const dueCustody = [...nextDay.unpairedReturns,...nextDay.pickups.flatMap(event=>event.concurrent_returns)]
      .filter(event=>event.reservation_id===custody.bookingId);
    assert.deepEqual(dueCustody.map(event=>event.item_tiles.map(item=>[item.name,item.qty])),[[[kits[0].title,2]]]);
    console.log('PASS paired exact website handover custody: only collected cameras are due back, and the uncollected lens is excluded.');
    const custodyBooking = { bookingId:custody.bookingId,token:'synthetic-test-admin-only' };
    const inspection = await siteBackend.client.query(makeFunctionReference('returnInspections:schedule'),custodyBooking);
    assert.equal(inspection.items.length,2,'Only the collected cameras need an inspection.');
    assert(inspection.items.every(item=>item.title.includes('Synthetic camera')));
    const managerInspection = await siteBackend.client.query(makeFunctionReference('returnInspections:context'),custodyBooking);
    assert.deepEqual(managerInspection.items.map(item=>item.key), inspection.items.map(item=>item.key));
    assert.equal(managerInspection.scheduledReturnEstimate?.source, 'scheduled_return');
    assert.equal(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(managerInspection.scheduledReturnEstimate.scheduledAt),'17:00');
    const custodyReturn = await siteBackend.client.action(makeFunctionReference('checkout:markReturned'),{
      ...custodyBooking, actualReturnedAt:Date.now(),chargeLate:false,sendReviewRequest:false,
      inspection:inspection.items.map(({key})=>({key,condition:'good',details:'',openCase:false})),
    });
    assert.equal(custodyReturn.ok,true);
    const custodyTerminal = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'),{bookingId:custody.bookingId});
    assert.equal(custodyTerminal.status,'returned');
    assert.equal((await managerBackend.client.action(makeFunctionReference('cross_stock_fixture:convert'),{booking:custodyTerminal})).receipts[0].outcome,'applied');
    assert.equal((await probeStock('partial-return',exactProjection.physicalReservations)).status,'confirmed',
      'Closing the partial pickup releases both the inspected camera units and the unused lens reservation.');
    console.log('PASS paired partial custody return: inspect the collected units only and release the entire rental allocation.');
  }
}

async function loadPairedInvoiceRoute(siteBackend) {
  const directory = fs.mkdtempSync(path.join(siteBackend.dir, 'invoice-pdf-'));
  const modulePath = path.join(directory, 'route.mjs');
  await require('esbuild').build({
    entryPoints: [path.join(siteBackend.dir, 'src/app/api/invoice/[id]/route.ts')],
    bundle: true, format: 'esm', platform: 'node', packages: 'external', jsx: 'automatic',
    alias: { '@': path.join(siteBackend.dir, 'src') }, outfile: modulePath,
  });
  const { GET } = await import(pathToFileURL(modulePath).href);
  return { GET, directory };
}

async function assertRenterReturnPdf(siteBackend, bookingId, renterReceipt, titles) {
  const { GET, directory } = await loadPairedInvoiceRoute(siteBackend);
  const previousBackend = process.env.NEXT_PUBLIC_CONVEX_URL;
  process.env.NEXT_PUBLIC_CONVEX_URL = siteBackend.client.url;
  const download = token => {
    const url = new URL(`http://127.0.0.1/api/invoice/${bookingId}?phase=return`);
    const request = new Request(url, { headers: { authorization: `Bearer ${token}` } });
    request.nextUrl = url;
    return GET(request, { params: Promise.resolve({ id: bookingId }) });
  };
  try {
    assert.equal((await download(renterReceipt.unrelatedToken)).status, 403);
    const response = await download(renterReceipt.renterToken);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const pdf = Buffer.from(await response.arrayBuffer());
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    const filename = path.join(directory, 'return.pdf');
    fs.writeFileSync(filename, pdf);
    const text = execFileSync('pdftotext', [filename, '-'], { encoding: 'utf8' });
    for (const title of titles) assert.ok(text.includes(title));
  } finally {
    if (previousBackend === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL;
    else process.env.NEXT_PUBLIC_CONVEX_URL = previousBackend;
  }
}

async function assertPrivateDeliveryPdf(siteBackend, route, proof) {
  const { GET, directory } = route;
  const { bookingId, otherBookingId, receiptId, quoteId, token, invoiceKey, label, amountPence, cardPence, creditPence } = proof;
  const previousBackend = process.env.NEXT_PUBLIC_CONVEX_URL;
  process.env.NEXT_PUBLIC_CONVEX_URL = siteBackend.client.url;
  const download = (id, headers) => {
    const url = new URL(`http://127.0.0.1/api/invoice/${id}?phase=delivery-adjustment&receiptId=${receiptId}`);
    const request = new Request(url, { headers });
    request.nextUrl = url;
    return GET(request, { params: Promise.resolve({ id }) });
  };
  try {
    assert.equal((await download(bookingId, { authorization: `Bearer ${token}` })).status, 403, 'A renter session alone cannot open the private mail attachment route');
    assert.equal((await download(bookingId, { 'x-invoice-key': 'wrong-fixture-key' })).status, 403);
    assert.equal((await download(otherBookingId, { 'x-invoice-key': invoiceKey })).status, 403, 'The same receipt ID cannot be rebound to another rental');
    const response = await download(bookingId, { 'x-invoice-key': invoiceKey });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('content-disposition'), `attachment; filename="DBC-D-${quoteId}.pdf"`);
    const pdf = Buffer.from(await response.arrayBuffer());
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    const filename = path.join(directory, `delivery-${quoteId}.pdf`);
    fs.writeFileSync(filename, pdf);
    const text = execFileSync('pdftotext', ['-layout', filename, '-'], { encoding: 'utf8' });
    const lines = text.split('\n').map(line => line.trim().replace(/\s+/g, ' '));
    assert(lines.includes(`Document: DBC-D-${quoteId}`), text);
    assert(lines.includes(`Rental reference: ${bookingId}`), text);
    for (const [description, pence] of [[label, amountPence], ['Paid by card', cardPence], ['Account credit applied', creditPence]]) {
      assert(lines.includes(`${description} £${(pence / 100).toFixed(2)}`), `Missing exact ${description} invoice line:\n${text}`);
    }
  } finally {
    if (previousBackend === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL;
    else process.env.NEXT_PUBLIC_CONVEX_URL = previousBackend;
  }
}

async function runReturnCaseCalendar(siteBackend, managerBackend, seed, inspect, call) {
  const website = siteBackend.client;
  const manager = managerBackend.client;
  const adminToken = 'synthetic-test-admin-only';
  const [cameraId, lensId] = await Promise.all([
    manager.mutation(seed, { name: 'Return-case camera' }),
    manager.mutation(seed, { name: 'Undamaged return-case lens' }),
  ]);
  const rental = await website.action(makeFunctionReference('cross_stock_fixture:seedActiveReturn'), {
    managerItems: [cameraId, lensId], qualifyRenterReceipt: true,
  });
  const booking = { bookingId: rental.bookingId };
  const project = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const readMirror = async () => (await manager.query(inspect, {})).reservations.find(
    row => row.hygglo_order_id === rental.bookingId && !row.is_obsolete,
  );
  const schedule = () => website.query(makeFunctionReference('returnInspections:schedule'), { ...booking, token: adminToken });
  const returnRental = () => website.action(makeFunctionReference('checkout:markReturned'), returnArgs);
  const convert = makeFunctionReference('cross_stock_fixture:convert');
  const issue = 'Camera casing cracked near the mount. Follow-up inspection is required.';
  const inspection = rental.inspection.map((item, index) => index ? item : {
    ...item, condition: 'issue', details: issue, openCase: true,
  });
  const returnArgs = { ...booking, token: adminToken, actualReturnedAt: Date.now(), inspection, chargeLate: false, sendReviewRequest: false };
  assert.equal((await project()).status, 'active');
  assert.equal((await deliver()).ok, true);
  const before = await readMirror();
  assert.equal(before.order_step, 'DELIVERED');
  assert.deepEqual((await schedule()).cases, []);

  const outcome = await returnRental();
  assert.equal(outcome.ok, true);
  assert.equal(outcome.lateAmount, 0);
  assert.equal(outcome.released, 0);
  const returned = await project();
  assert.equal(returned.status, 'returned');
  const { cases } = await schedule();
  assert.equal(cases.length, 1);
  const [record] = cases;
  assert.equal(record.itemKey, inspection[0].key);
  assert.equal(record.status, 'open');
  assert.equal(returned.damageCases[0].rmv2ItemId, cameraId);
  assert.equal(returned.damageCases[0].details, issue);
  assert.equal((await returnRental()).ok, true);
  assert.equal((await project()).revision, returned.revision);
  assert.equal((await schedule()).cases.length, 1);
  const returnStatement = (await website.query(makeFunctionReference('bookings:invoiceData'), {
    ...booking, token: rental.renterReceipt.renterToken,
  })).returnStatement;
  const conditions = rows => Object.fromEntries(rows.map(({ key, condition }) => [key, condition]));
  assert.deepEqual(conditions(returnStatement.inspection), conditions(inspection));

  assert.equal((await deliver()).ok, true);
  const terminal = await readMirror();
  assert.equal(terminal._id, before._id);
  assert.equal(terminal.status, 'completed');
  const managerCases = () => manager.query(makeFunctionReference('cross_stock_fixture:inspectReturnCase'), { caseId: record._id });
  const [claim] = await managerCases();
  assert.equal(claim.site_booking_id, rental.bookingId);
  assert.equal(claim.reservation_id, terminal._id);
  assert.equal(claim.site_item_key, record.itemKey);
  assert.equal(claim.site_case_status, 'open');
  assert.deepEqual(claim.repair_item_ids, [cameraId]);
  assert.equal(claim.amount_gbp, 0);
  assert.equal(claim.description, issue);
  const repeated = await manager.action(convert, { booking: returned });
  assert.equal(repeated.receipts[0].outcome, 'unchanged');
  assert.equal((await managerCases()).length, 1);

  const resolution = 'Inspection complete. No customer charge and no further action.';
  const closeArgs = { ...booking, caseId: record._id, resolution, confirmed: true, expectedVersion: 0, expectedUpdateCount: 0 };
  await assert.rejects(website.mutation(makeFunctionReference('returnInspections:closeCase'), {
    ...closeArgs, token: rental.renterReceipt.renterToken,
  }), /unauthorized/i);
  await website.mutation(makeFunctionReference('returnInspections:closeCase'), { ...closeArgs, token: adminToken });
  const closed = await project();
  assert.equal(closed.damageCases[0].status, 'closed');
  assert.equal((await deliver()).ok, true);
  const stale = await manager.action(convert, { booking: returned });
  assert.equal(stale.receipts[0].outcome, 'stale');
  const finalCases = await managerCases();
  assert.equal(finalCases.length, 1);
  assert.equal(finalCases[0]._id, claim._id);
  assert.equal(finalCases[0].site_case_status, 'closed');
  assert.equal(finalCases[0].site_case_resolution, resolution);
  assert.equal(finalCases[0].amount_gbp, 0);
  const lens = returned.physicalReservations.find(row => row.rmv2ItemId === lensId);
  assert.equal((await call({ operation: 'acquire', args: {
    requestId: 'return-case-unaffected-lens', items: [{ itemId: lensId, start: lens.start, returnAt: lens.end - 3600000, quantity: 1 }],
  } })).status, 'confirmed', 'The unrelated lens re-enters stock after the return');
  console.log('PASS paired inspected return: one exact camera case, unchanged replay, staff-only closure, stale update rejection, and no hold on the returned lens.');
}

async function qualifyExpiredSwapCheckout(siteBackend, managerBackend, seed, inspect, call, provider) {
  const website = siteBackend.client, manager = managerBackend.client;
  const [original, replacement] = await Promise.all([
    manager.mutation(seed, { name: 'Equipment change original' }),
    manager.mutation(seed, { name: 'Equipment change replacement' }),
  ]);
  const token = 'synthetic-expired-swap-renter';
  const rental = await website.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: original, newManagerId: replacement, newPrice: 15, renterToken: token,
  });
  const booking = { bookingId: rental.bookingId };
  await website.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), booking);
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  await website.mutation(makeFunctionReference('cross_stock_fixture:advanceRevision'), booking);
  assert.equal((await deliver()).ok, true);
  const mirror = async () => (await manager.query(inspect, {})).reservations.find(row => row.hygglo_order_id === rental.bookingId);
  const originalMirror = await mirror();
  assert.equal(originalMirror.site_item_windows[0].item_id, original);
  const proposal = { token: 'synthetic-test-admin-only', ...booking, lineIndex: 0, newListingId: rental.newId };
  const preview = await website.query(makeFunctionReference('rentalSwapState:preview'), proposal);
  assert.equal(preview.quote.deltaPence, 500);
  const swapId = await website.mutation(makeFunctionReference('rentalSwapState:propose'), {
    ...proposal, requestId: 'paired-expired-equipment-payment', quoteSnapshot: preview.quoteSnapshot, confirmed: true,
  });
  await website.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionWallet'), { ...booking, amount: 2 });
  const accepted = await website.action(makeFunctionReference('rentalSwapPayments:accept'), {
    token, id: swapId, expectedDeltaPence: 500, confirmed: true, useAccountCredit: true,
  });
  assert.ok(accepted.url);
  const read = () => website.query(makeFunctionReference('cross_stock_fixture:inspectSwap'), { ...booking, swapId });
  const awaiting = await read();
  const claimId = awaiting.operations.find(operation => operation.operation === 'acquire').receipt.requestId;
  const claim = async () => (await manager.query(inspect, {})).claims.find(row => row.requestId === claimId);
  const stock = (itemId, phase) => call({ operation: 'acquire', args: {
    requestId: 'expired-swap-' + phase, items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  const wallet = () => website.query(makeFunctionReference('accountCredits:balance'), { token });
  const session = provider.sessions.get(awaiting.swap.sessionId);
  assert.equal(session.amount_total, 300);
  assert.equal(awaiting.swap.status, 'awaiting_payment');
  assert.equal(awaiting.booking.activeItemSwapId, swapId);
  assert.equal((await wallet()).available, 0);
  assert.equal((await claim()).holdsStock, true);
  assert.equal((await stock(replacement, 'before')).status, 'capacity_conflict');
  const intentId = 'pi_synthetic_expired_item_change';
  const intent = { id: intentId, amount: 300, amount_received: 0, currency: 'gbp', metadata: session.metadata };
  Object.assign(session, { status: 'expired', payment_intent: intentId });
  const checkout = () => website.action(makeFunctionReference('checkout:finalize'), { sessionId: session.id });
  const withdraw = () => website.action(makeFunctionReference('rentalSwapPayments:withdraw'), { token: 'synthetic-test-admin-only', id: swapId });
  provider.payments.set(intentId, { ...intent, status: 'processing' });
  await assert.rejects(checkout(), /payment outcome is still unresolved/);
  await assert.rejects(withdraw(), /payment outcome is still unresolved/);
  assert.equal((await read()).swap.status, 'awaiting_payment');
  assert.equal((await read()).operations.some(operation => operation.operation === 'releasePrepared'), false);
  assert.equal((await wallet()).available, 0);
  assert.equal((await claim()).holdsStock, true);

  provider.payments.set(intentId, { ...intent, status: 'canceled' });
  assert.deepEqual(await checkout(), { ...booking, paid: false, expired: true });
  const expired = await read();
  assert.equal(expired.swap.status, 'expired');
  assert.equal(expired.swap.expiredSessionEvidence.sessionId, session.id);
  assert.equal(expired.booking.activeItemSwapId, swapId);
  assert.equal((await wallet()).available, 2);
  assert.equal((await stock(replacement, 'unacknowledged')).status, 'capacity_conflict');
  const release = expired.operations.find(operation => operation.operation === 'releasePrepared');
  assert.equal(release.state, 'pending');
  const env = (key, value) => run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  const recover = () => website.action(makeFunctionReference('cross_stock_fixture:recoverCompensatedRelease'), { id: release._id });
  await env('SYNTHETIC_LOSE_PREPARED_RELEASE_RESPONSE', 'true');
  try {
    assert.deepEqual(await recover(), { status: 'unknown' });
    assert.equal((await claim()).holdsStock, false);
    assert.equal((await read()).booking.activeItemSwapId, swapId);
  } finally {
    await env('SYNTHETIC_LOSE_PREPARED_RELEASE_RESPONSE', 'false');
  }
  assert.deepEqual(await recover(), { status: 'confirmed' });
  const final = await read();
  assert.equal(final.booking.activeItemSwapId, undefined);
  assert.equal(final.booking.lineItems[0].listingId, rental.item.listingId);
  assert.equal(final.receipt, null);
  assert.equal(final.operations.find(operation => operation.operation === 'releasePrepared').receipt.replayed, true);
  assert.deepEqual(await checkout(), { ...booking, paid: false, expired: true });
  assert.equal((await read()).operations.filter(operation => operation.operation === 'releasePrepared').length, 1);
  assert.equal((await wallet()).available, 2);
  assert.deepEqual((await mirror()).site_item_windows, originalMirror.site_item_windows);
  assert.equal((await stock(original, 'original-after')).status, 'capacity_conflict');
  assert.equal((await stock(replacement, 'replacement-after')).status, 'confirmed');
  console.log('PASS paired expired swap checkout: processing payment protects stock and credit, canceled evidence settles the exact expiry, and one replay releases only the replacement.');
}

async function runPaidDeliveryCalendar(siteBackend, managerBackend, seed, inspect, call) {
  const provider = await startSwapProvider(siteBackend);
  const { sessions, payments } = provider;
  const invoiceKey = 'synthetic-private-delivery-invoice-key';
  for (const [key, value] of [
    ['APP_URL', 'https://fixture.invalid'],
    ['STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID', 'pmc_synthetic'],
    ['RENTAL_COLLECTION_REQUEST_ENABLED', 'true'],
    ['RENTAL_COLLECTION_QUOTE_ENABLED', 'true'],
    ['INVOICE_SECRET', invoiceKey],
  ]) {
    await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  }
  const website = siteBackend.client;
  const manager = managerBackend.client;
  const adminToken = 'synthetic-test-admin-only';
  const address = '12 Fixture Lane, London SW1A 1AA';
  const createQuote = makeFunctionReference('rentalDelivery:createQuote');
  let otherBookingId;
  for (const scenario of ['one_way', 'round_trip', 'credit_and_card']) {
    const token = 'synthetic-delivery-' + scenario;
    const useAccountCredit = scenario === 'credit_and_card';
    const [oldManagerId, newManagerId] = await Promise.all([
      manager.mutation(seed, { name: 'Paid delivery camera' }),
      manager.mutation(seed, { name: 'Unused delivery alternative' }),
    ]);
    const rental = await website.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), { oldManagerId, newManagerId, renterToken: token });
    const booking = { bookingId: rental.bookingId };
    const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
    const projection = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
    const mirror = async (revision) => {
      for (let attempt = 0; attempt < 30; attempt++) {
        const { reservations } = await manager.query(inspect, {});
        const rows = reservations.filter(row => row.hygglo_order_id === rental.bookingId && !row.is_obsolete);
        assert.ok(rows.length <= 1, 'Only one active Manager mirror is allowed per booking');
        if (rows[0] && (revision == null || rows[0].site_revision === revision)) return rows[0];
        await sleep(100);
      }
      assert.fail('Rental Manager did not acknowledge the expected delivery revision');
    };
    const deliverRevision = async revision => {
      const result = await deliver();
      assert.ok(result.ok || result.reason === 'not_due_or_claimed', JSON.stringify(result));
      return mirror(revision);
    };
    await website.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), booking);
    await website.mutation(makeFunctionReference('cross_stock_fixture:advanceRevision'), booking);
    const original = await projection();
    const originalMirror = await deliverRevision(original.revision);
    assert.equal(originalMirror.pickup_method, 'collection');
    assert.equal(originalMirror.return_method, 'collection');
    assert.equal(originalMirror.site_item_windows[0].item_id, oldManagerId);

    const steps = scenario === 'round_trip' ? ['round_trip'] : ['one_way', 'collection_only'];
    const invoiceRoute = useAccountCredit ? await loadPairedInvoiceRoute(siteBackend) : undefined;
    const invoiceProofs = [];
    for (const deliveryLegs of steps) {
      const requestKey = (scenario + '-' + deliveryLegs).replaceAll('_', '-');
      const prior = await projection();
      const priorMirror = await mirror(prior.revision);
      const priorSessionCount = sessions.size;
      await website.mutation(makeFunctionReference('rentalRequests:submit'), {
        ...booking, token, requestId: 'paired-delivery-request-' + requestKey, kind: 'delivery',
        deliveryLegs, detail: deliveryLegs === 'collection_only' ? 'Please collect my rental from the existing delivery address.' : 'Please deliver my rental to ' + address + '.',
      });
      const quoteArgs = { ...booking, token: adminToken, requestId: 'paired-delivery-quote-' + requestKey, deliveryLegs, deliveryAddress: address };
      await assert.rejects(website.action(createQuote, quoteArgs), /Review the renter/);
      assert.equal(sessions.size, priorSessionCount);
      const requests = await website.query(makeFunctionReference('rentalRequests:list'), {
        ...booking, token, paginationOpts: { cursor: null, numItems: 10 },
      });
      const request = requests.page.find(row => row.kind === 'delivery' && row.requestedDeliveryLegs === deliveryLegs);
      assert.ok(request);
      await website.mutation(makeFunctionReference('rentalRequests:review'), {
        ...booking, token: adminToken, id: request._id, decision: 'approved', note: 'Delivery type approved',
      });
      if (deliveryLegs === 'collection_only') {
        await assert.rejects(website.action(createQuote, { ...quoteArgs, deliveryAddress: '50 Other Street, London SW1A 1AA' }), /existing delivery needs checking/);
      }
      const quote = await website.action(createQuote, quoteArgs);
      assert.equal(quote.status, 'awaiting_acceptance');
      assert.ok(quote.amountPence > 0);
      const readQuote = () => website.query(makeFunctionReference('rentalDeliveryState:customerQuote'), { ...booking, token, id: quote.id });
      const offeredTerms = await readQuote();
      assert.match(offeredTerms.termsVersion, /\+2026-11-chat-delivery-v4$/);
      assert.match(offeredTerms.termsText, deliveryLegs === 'one_way' ? /Trafalgar Square/ : deliveryLegs === 'collection_only' ? /existing delivery remains unchanged/ : /courier delivery to your address and courier collection/);
      await assert.rejects(website.action(makeFunctionReference('rentalDelivery:accept'), { token, id: quote.id, accepted: false }), /tick the delivery-terms box/);
      assert.equal(sessions.size, priorSessionCount, 'A refused terms checkbox cannot create a payment session');
      const creditPence = !useAccountCredit ? 0 : deliveryLegs === 'one_way' ? 400 : quote.amountPence;
      const cardPence = quote.amountPence - creditPence;
      const wallet = () => website.query(makeFunctionReference('accountCredits:balance'), { token });
      const receipt = () => website.query(makeFunctionReference('cross_stock_fixture:inspectDeliveryFunding'), { id: quote.id });
      if (useAccountCredit) {
        assert.ok(deliveryLegs !== 'one_way' || cardPence > 0, 'Outward delivery must use both funding sources');
        await website.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionWallet'), {
          ...booking, amount: (creditPence + (cardPence === 0 ? 500 : 0)) / 100,
        });
      }
      const accept = () => website.action(makeFunctionReference('rentalDelivery:accept'), { token, id: quote.id, accepted: true, useAccountCredit });
      const accepted = await accept();
      assert.equal(accepted.paid, cardPence === 0);
      assert.equal(accepted.cardDuePence, cardPence);
      assert.equal(accepted.creditAppliedPence, creditPence);
      let finalize;
      if (cardPence > 0) {
        const session = [...sessions.values()].find(session => session.metadata.rentalDeliveryQuoteId === quote.id);
        assert.ok(session);
        assert.equal(accepted.url, session.url);
        assert.equal(session.amount_total, cardPence);
        if (useAccountCredit) {
          assert.equal((await receipt()).creditState, 'reserved');
          assert.equal((await wallet()).available, 0);
          assert.equal((await accept()).url, session.url);
          assert.equal(sessions.size, priorSessionCount + 1);
        }
        finalize = () => website.action(makeFunctionReference('cross_stock_fixture:finalizeDelivery'), { id: quote.id, sessionId: session.id });
        await assert.rejects(finalize(), /Stripe has not confirmed/);
        assert.equal((await receipt()).receiptCount, 0);
        const unpaid = await projection();
        assert.equal(unpaid.fulfilment, prior.fulfilment);
        assert.equal(unpaid.deliveryLegs, prior.deliveryLegs);
        assert.equal((await mirror()).pickup_method, priorMirror.pickup_method);
        assert.equal((await mirror()).return_method, priorMirror.return_method);

        const paymentId = 'pi_test_synthetic_delivery_' + scenario + '_' + deliveryLegs;
        const intent = { id: paymentId, status: 'succeeded', currency: 'gbp', amount_received: cardPence, metadata: session.metadata };
        Object.assign(session, { status: 'complete', payment_status: 'paid', payment_intent: paymentId });
        if (useAccountCredit) {
          payments.set(paymentId, { ...intent, amount_received: cardPence + 1 });
          await assert.rejects(finalize(), /does not match the accepted delivery balance/);
          assert.equal((await receipt()).creditState, 'reserved');
          assert.equal((await receipt()).receiptCount, 0);
          assert.equal((await projection()).revision, unpaid.revision);
          assert.equal((await mirror()).pickup_method, priorMirror.pickup_method);
        }
        payments.set(paymentId, intent);
        assert.deepEqual(await finalize(), { ...booking, amountPence: quote.amountPence, paid: true, already: false });
      } else {
        assert.equal(accepted.url, null);
        assert.equal(sessions.size, priorSessionCount, 'Credit-only collection must never open card checkout');
      }
      const settled = await projection();
      assert.equal(settled.fulfilment, 'delivery');
      assert.equal(settled.deliveryLegs, deliveryLegs === 'collection_only' ? 'round_trip' : deliveryLegs);
      assert.equal(settled.deliveryAddress, address);
      assert.equal(Math.round((settled.total - prior.total) * 100), quote.amountPence);
      assert.deepEqual(settled.lineItems, original.lineItems);
      assert.deepEqual(settled.physicalReservations, original.physicalReservations);
      const updatedMirror = await deliverRevision(settled.revision);
      assert.equal(updatedMirror._id, originalMirror._id);
      assert.equal(updatedMirror.pickup_method, 'delivery');
      assert.equal(updatedMirror.return_method, deliveryLegs === 'one_way' ? 'collection' : 'delivery');
      assert.equal(updatedMirror.start_date, originalMirror.start_date);
      assert.equal(updatedMirror.end_date, originalMirror.end_date);
      assert.deepEqual(updatedMirror.site_item_windows, originalMirror.site_item_windows);
      const capacity = await call({ operation: 'acquire', args: {
        requestId: 'paid-delivery-stock-probe-' + scenario + '-' + deliveryLegs,
        items: [{ itemId: oldManagerId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
      } });
      assert.equal(capacity.status, 'capacity_conflict', 'Delivery does not free stock already booked by the renter');
      if (finalize) assert.deepEqual(await finalize(), { ...booking, paid: true, already: true });
      if (useAccountCredit) {
        assert.equal((await accept()).paid, true);
        assert.equal((await wallet()).available, cardPence > 0 ? 0 : 5);
      }
      assert.equal((await projection()).revision, settled.revision);
      const { status, sessionId, ...fundingReceipt } = await receipt();
      assert.equal(status, 'paid');
      assert.equal(!!sessionId, cardPence > 0);
      assert.deepEqual(fundingReceipt, {
        receiptCount: 1, creditState: useAccountCredit ? 'consumed' : null,
        amountPence: quote.amountPence, cardPaidPence: cardPence, creditAppliedPence: creditPence,
      });
      if (invoiceRoute) {
        const receiptId = await website.query(makeFunctionReference('cross_stock_fixture:inspectDeliveryInvoice'), { id: quote.id });
        assert.ok(receiptId);
        invoiceProofs.push({ bookingId: rental.bookingId, otherBookingId, receiptId, quoteId: quote.id, token, invoiceKey,
          label: deliveryLegs === 'one_way' ? 'One-way delivery' : 'Return collection', amountPence: quote.amountPence, cardPence, creditPence });
      }
      const renterQuote = await readQuote();
      assert.equal(renterQuote.status, 'paid');
      assert.equal(renterQuote.termsVersion, offeredTerms.termsVersion);
      assert.equal(renterQuote.termsText, offeredTerms.termsText);
      const messages = await website.query(makeFunctionReference('rentalChat:messages'), {
        ...booking, token, paginationOpts: { cursor: null, numItems: 25 },
      });
      assert.equal(messages.page.filter(row => row.meta?.kind === 'delivery_paid' && row.meta.deliveryQuoteId === quote.id).length, 1);
      console.log('PASS paired paid delivery ' + deliveryLegs + (useAccountCredit ? (cardPence > 0 ? ' (mixed funding)' : ' (credit only)') : '') + ': approved directions, exact stock windows, and unchanged revision on payment replay.');
    }
    if (invoiceRoute) {
      for (const proof of invoiceProofs) await assertPrivateDeliveryPdf(siteBackend, invoiceRoute, proof);
      console.log('PASS paired private delivery invoices: historical mixed-funded outward delivery and credit-only return collection render from the settled receipts.');
    }
    otherBookingId = rental.bookingId;
  }
  return provider;
}

async function qualifyInterruptedDelivery(siteBackend, managerBackend, seed, inspect, call, provider) {
  const { sessions, payments, loseDeliveryCreateReply } = provider;
  const website = siteBackend.client, manager = managerBackend.client;
  const [itemId, alternativeId] = await Promise.all([
    manager.mutation(seed, { name: 'Interrupted delivery camera' }),
    manager.mutation(seed, { name: 'Unused delivery alternative' }),
  ]);
  const token = 'synthetic-interrupted-delivery-renter';
  const rental = await website.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: itemId, newManagerId: alternativeId, renterToken: token,
  });
  const booking = { bookingId: rental.bookingId };
  const renter = { ...booking, token };
  const admin = { ...booking, token: 'synthetic-test-admin-only' };
  const projection = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const mirror = async () => (await manager.query(inspect, {})).reservations.find(row => row.hygglo_order_id === rental.bookingId);
  await website.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), booking);
  await website.mutation(makeFunctionReference('cross_stock_fixture:advanceRevision'), booking);
  assert.equal((await deliver()).ok, true);
  const original = await projection(), originalMirror = await mirror();
  const { pickup_method: pickupMethod, return_method: returnMethod } = originalMirror;
  assert.equal(pickupMethod, 'collection');
  assert.equal(returnMethod, 'collection');
  const address = '12 Fixture Lane, London SW1A 1AA';
  const submit = makeFunctionReference('rentalRequests:submit');
  await website.mutation(submit, {
    ...renter, requestId: 'paired-lost-delivery-checkout-request', kind: 'delivery',
    deliveryLegs: 'one_way', detail: 'Please deliver my camera to ' + address + '.',
  });
  const { page: [request] } = await website.query(makeFunctionReference('rentalRequests:list'), {
    ...renter, paginationOpts: { cursor: null, numItems: 10 },
  });
  await website.mutation(makeFunctionReference('rentalRequests:review'), {
    ...admin, id: request._id, decision: 'approved', note: 'One-way delivery approved for a quote.',
  });
  const quote = await website.action(makeFunctionReference('rentalDelivery:createQuote'), {
    ...admin, requestId: 'paired-lost-delivery-checkout-quote', deliveryLegs: 'one_way', deliveryAddress: address,
  });
  await website.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionWallet'), { ...booking, amount: 4 });
  const read = () => website.query(makeFunctionReference('cross_stock_fixture:inspectDeliveryFunding'), { id: quote.id });
  const wallet = () => website.query(makeFunctionReference('accountCredits:balance'), { token });
  const accept = () => website.action(makeFunctionReference('rentalDelivery:accept'), { token, id: quote.id, accepted: true, useAccountCredit: true });
  const initialSessionCount = sessions.size;
  loseDeliveryCreateReply.add(quote.id);
  await assert.rejects(accept(), /fetch failed|socket|connection closed before message completed/i);
  assert.equal(sessions.size, initialSessionCount + 1);
  const unbound = await read();
  assert.equal(unbound.status, 'creating_checkout');
  assert.equal(unbound.sessionId, null);
  assert.equal(unbound.creditState, 'reserved');
  assert.equal(unbound.receiptCount, 0);
  assert.equal((await wallet()).available, 0);
  assert.equal((await projection()).fulfilment, original.fulfilment);
  assert.deepEqual((await mirror()).site_item_windows, originalMirror.site_item_windows);
  assert.equal((await mirror()).pickup_method, pickupMethod);

  const recovery = makeFunctionReference('rentalDelivery:recoverQuotePayment');
  const recoveryArgs = { token: admin.token, id: quote.id };
  await assert.rejects(website.action(recovery, { ...recoveryArgs, token }), /unauthorized/i);
  assert.deepEqual(await website.action(recovery, recoveryArgs), { status: 'open' });
  assert.deepEqual(await website.action(recovery, recoveryArgs), { status: 'open' });
  const reopened = await read();
  const session = sessions.get(reopened.sessionId);
  assert.equal(reopened.status, 'checkout_open');
  assert.equal(reopened.creditState, 'reserved');
  assert.equal(session.metadata.rentalDeliveryQuoteId, quote.id);
  assert.equal(session.amount_total, quote.amountPence - 400);
  assert.ok(session.amount_total > 0);
  assert.equal((await accept()).url, session.url);
  assert.equal(sessions.size, initialSessionCount + 1);
  assert.equal((await mirror()).return_method, returnMethod);
  const paymentId = 'pi_synthetic_recovered_delivery_checkout';
  payments.set(paymentId, { id: paymentId, status: 'succeeded', currency: 'gbp', amount_received: session.amount_total, metadata: session.metadata });
  Object.assign(session, { status: 'complete', payment_status: 'paid', payment_intent: paymentId });
  const checkout = makeFunctionReference('checkout:finalize');
  const checkoutArgs = { sessionId: session.id };
  const outcome = await website.action(checkout, checkoutArgs);
  assert.equal(outcome.paid, true);
  assert.equal(outcome.bookingId, rental.bookingId);
  const applied = await read();
  assert.equal(applied.status, 'paid');
  assert.equal(applied.creditState, 'consumed');
  assert.equal(applied.receiptCount, 1);
  assert.equal(applied.cardPaidPence, session.amount_total);
  assert.equal(applied.creditAppliedPence, 400);
  const committed = await projection();
  assert.equal(committed.deliveryLegs, 'one_way');
  assert.equal((await deliver()).ok, true);
  const updatedMirror = await mirror();
  assert.equal(updatedMirror.pickup_method, 'delivery');
  assert.equal(updatedMirror.return_method, returnMethod);
  assert.equal(updatedMirror.site_revision, committed.revision);
  assert.deepEqual(updatedMirror.site_item_windows, originalMirror.site_item_windows);
  const contention = await call({ operation: 'acquire', args: {
    requestId: 'interrupted-delivery-existing-gear', items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  assert.equal(contention.status, 'capacity_conflict');
  assert.equal((await website.action(checkout, checkoutArgs)).paid, true);
  assert.deepEqual(await website.action(recovery, recoveryArgs), { status: 'paid' });
  assert.equal((await read()).receiptCount, 1);
  assert.equal((await projection()).revision, committed.revision);
  assert.equal(sessions.size, initialSessionCount + 1);
  console.log('PASS paired interrupted delivery: one mixed-funded session survives a lost creation reply, staff recover the exact link, and payment updates only the outward leg once.');
}

async function runConfirmedCancellationCalendar(siteBackend, managerBackend, seed, inspect, call, provider) {
  for (const policy of ['full_refund', 'store_credit', 'no_refund']) {
    await qualifyRenterCancellation(siteBackend, managerBackend, seed, inspect, call, provider, policy);
  }
}

async function qualifyPaidPendingRefund(siteBackend, managerBackend, seed, inspect, call, provider) {
  const { payments, syntheticRefunds } = provider;
  const website = siteBackend.client, manager = managerBackend.client;
  const itemId = await manager.mutation(seed, { name: 'Paid pending cancellation with renter refund' });
  const rental = await website.action(makeFunctionReference('cross_stock_fixture:seedPaidPendingCancellation'), {
    managerItemId: itemId, refundRenter: true,
  });
  const booking = { bookingId: rental.bookingId };
  const renter = { ...booking, token: rental.renterToken };
  const admin = { ...booking, token: 'synthetic-test-admin-only' };
  const snapshot = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const available = async () => (await website.query(makeFunctionReference('availability:forCart'), { items: [rental.item] }))[rental.item.listingId].ok;
  const requests = async () => (await website.query(makeFunctionReference('rentalRequests:list'), {
    ...renter, paginationOpts: { cursor: null, numItems: 10 },
  })).page;
  const probeStock = phase => call({ operation: 'acquire', args: {
    requestId: 'paid-pending-refund-' + phase,
    items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  const approvalRefunds = () => [...syntheticRefunds.values()].filter(refund => refund.payment_intent === rental.paymentIntentId);
  payments.set(rental.paymentIntentId, {
    id: rental.paymentIntentId, status: 'succeeded', currency: 'gbp', amount_received: 2000, metadata: { bookingId: rental.bookingId },
  });
  const pending = await snapshot();
  assert.equal(pending.status, 'pending_verification');
  assert.equal((await deliver()).ok, true);
  assert.equal(await available(), false);
  assert.equal((await probeStock('initial')).status, 'capacity_conflict');
  const before = await manager.query(inspect, {});
  const mirror = before.reservations.find(row => row.hygglo_order_id === rental.bookingId);
  const stockClaim = before.claims.find(row => row.booking_id === rental.bookingId);
  assert.equal(mirror.booking_status, 'pending_verification');
  assert.equal(stockClaim.holdsStock, true);

  const context = await website.query(makeFunctionReference('rentalRequests:context'), renter);
  assert.equal(context.canRequestPaidPendingCancellation, true);
  assert.equal(context.cancellationKind, 'full_refund');
  const submit = makeFunctionReference('rentalRequests:submit');
  const proposal = { ...renter, kind: 'cancel', requestId: 'paired-paid-pending-renter-refund', detail: 'Please cancel my rental and return the original payment.',
    displayedCancellationKind: context.cancellationKind, displayedCancellationVersion: context.cancellationTermsVersion,
  };
  const submitted = await website.mutation(submit, proposal);
  assert.equal((await website.mutation(submit, proposal)).messageId, submitted.messageId);
  const [request] = await requests();
  assert.equal(request.status, 'pending');
  assert.equal(approvalRefunds().length, 0);
  const approve = makeFunctionReference('rentalRequests:approveAndApply');
  const approval = { ...admin, id: request._id, note: 'Agreed to cancel and refund the original rental charge.' };
  await assert.rejects(website.action(approve, { ...approval, token: renter.token }), /unauthorized/i);
  assert.equal((await website.action(approve, approval)).status, 'processing');
  assert.equal(approvalRefunds().length, 1);
  const [refund] = approvalRefunds();
  assert.equal(refund.amount, 2000);
  assert.equal((await snapshot()).status, 'pending_verification');
  assert.equal(await available(), false);
  assert.equal((await probeStock('refund-pending')).status, 'capacity_conflict');

  refund.status = 'succeeded';
  assert.equal((await website.action(approve, approval)).status, 'applied');
  const terminal = await snapshot();
  assert.equal(terminal.status, 'cancelled');
  assert.equal(await available(), true);
  assert.equal((await probeStock('before-callback')).status, 'capacity_conflict');
  const receipt = await deliver();
  assert.equal(receipt.ok, true, JSON.stringify(receipt));
  const settled = await manager.query(inspect, {});
  const cancelledMirror = settled.reservations.find(row => row._id === mirror._id);
  assert.equal(cancelledMirror.status, 'cancelled');
  assert.equal(cancelledMirror.site_revision, terminal.revision);
  assert.equal(settled.claims.find(row => row._id === stockClaim._id).holdsStock, false);
  assert.equal((await manager.action(makeFunctionReference('cross_stock_fixture:convert'), { booking: pending })).receipts[0].outcome, 'stale');
  assert.equal((await probeStock('released')).status, 'confirmed');
  assert.equal((await website.action(approve, approval)).status, 'applied');
  assert.equal((await requests())[0].execution.status, 'applied');
  assert.equal((await snapshot()).revision, terminal.revision);
  assert.equal(approvalRefunds().length, 1);
  console.log('PASS paired paid pending renter cancellation: only staff can approve, one original-payment refund holds stock until success, and the Manager callback releases the exact paid claim.');
}

async function qualifyMixedFundedDowngrade(siteBackend, managerBackend, seed, inspect, call, provider) {
  const { sessions, payments, syntheticRefunds } = provider;
  const website = siteBackend.client, manager = managerBackend.client;
  const [originalItemId, replacementItemId] = await Promise.all([
    manager.mutation(seed, { name: 'Mixed-funded original camera' }),
    manager.mutation(seed, { name: 'Lower-priced replacement camera' }),
  ]);
  const token = 'synthetic-mixed-funded-downgrade-renter';
  const paymentIntentId = 'pi_synthetic_mixed_funding_downgrade_original';
  const rental = await website.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: originalItemId, newManagerId: replacementItemId, newPrice: 3, paymentIntentId, renterToken: token,
  });
  const booking = { bookingId: rental.bookingId };
  const creditId = await website.mutation(makeFunctionReference('cross_stock_fixture:seedMixedBookingFunding'), { ...booking, credit: 5 });
  await website.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), booking);
  await website.mutation(makeFunctionReference('cross_stock_fixture:advanceRevision'), booking);
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  assert.equal((await deliver()).ok, true);
  payments.set(paymentIntentId, { id: paymentIntentId, status: 'succeeded', currency: 'gbp', amount_received: 500, metadata: { bookingId: rental.bookingId } });
  const initialSessionCount = sessions.size;
  const readWallet = async () => (await website.query(makeFunctionReference('accountCredits:history'), {
    token, paginationOpts: { cursor: null, numItems: 10 },
  })).page;
  const activeMirror = async () => (await manager.query(inspect, {})).reservations.find(row => row.hygglo_order_id === rental.bookingId);
  const probeStock = (itemId, suffix) => call({ operation: 'acquire', args: {
    requestId: 'mixed-downgrade-' + suffix, items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  const originalMirror = await activeMirror();
  assert.equal(originalMirror.site_item_windows[0].item_id, originalItemId);
  const proposal = { ...booking, token: 'synthetic-test-admin-only', lineIndex: 0, newListingId: rental.newId };
  const preview = await website.query(makeFunctionReference('rentalSwapState:preview'), proposal);
  assert.equal(preview.quote.deltaPence, -500);
  assert.deepEqual(preview.quote.restore.map(row => [row.creditId, row.amountPence]), [[creditId, 200]]);
  const swapId = await website.mutation(makeFunctionReference('rentalSwapState:propose'), {
    ...proposal, requestId: 'synthetic-mixed-funding-downgrade', quoteSnapshot: preview.quoteSnapshot, confirmed: true,
  });
  const accept = makeFunctionReference('rentalSwapPayments:accept');
  const choice = { token, id: swapId, expectedDeltaPence: -500, confirmed: true };
  const read = () => website.query(makeFunctionReference('cross_stock_fixture:inspectSwap'), { ...booking, swapId });
  const refundRows = () => [...syntheticRefunds.values()].filter(refund => refund.payment_intent === paymentIntentId);
  assert.equal((await website.action(accept, choice)).status, 'pending');
  assert.equal((await website.action(accept, choice)).status, 'pending');
  const pending = await read();
  assert.equal(pending.booking.lineItems[0].listingId, rental.item.listingId);
  assert.equal(pending.booking.creditApplied, 5);
  assert.equal((await readWallet()).filter(credit => credit.remaining > 0).length, 0);
  assert.deepEqual((await activeMirror()).site_item_windows, originalMirror.site_item_windows);
  assert.equal((await probeStock(originalItemId, 'original-pending')).status, 'capacity_conflict');
  assert.equal((await probeStock(replacementItemId, 'replacement-pending')).status, 'capacity_conflict');
  assert.equal(refundRows().length, 1);
  const [refund] = refundRows();
  assert.equal(refund.amount, 500);

  refund.status = 'succeeded';
  const paid = await website.action(accept, choice);
  const settled = await read();
  assert.equal(paid.applied, true, JSON.stringify({ result: paid, status: settled.swap.status, error: settled.swap.reconcileError }));
  assert.equal(settled.receipt.deliveryState, 'pending');
  assert.equal(settled.booking.lineItems[0].listingId, rental.newId);
  assert.equal(settled.booking.creditApplied, 3);
  assert.deepEqual(settled.booking.checkoutLineCreditSources.map(row => [row.creditId, row.amount]), [[creditId, 3]]);
  assert.deepEqual((await readWallet()).filter(credit => credit.remaining > 0).map(credit => [credit.amount, credit.remaining]), [[2, 2]]);
  assert.equal((await activeMirror()).site_item_windows[0].item_id, originalItemId);
  assert.equal((await probeStock(originalItemId, 'before-ack')).status, 'capacity_conflict');
  await website.mutation(makeFunctionReference('cross_stock_fixture:expedite'), booking);
  const delivery = await deliver();
  assert.equal(delivery.ok, true, JSON.stringify(delivery));
  const acknowledged = await read();
  assert.equal(acknowledged.receipt.deliveryState, 'acknowledged');
  assert.equal((await activeMirror()).site_item_windows[0].item_id, replacementItemId);
  assert.equal((await probeStock(originalItemId, 'released')).status, 'confirmed');
  assert.equal((await probeStock(replacementItemId, 'committed')).status, 'capacity_conflict');
  assert.equal((await website.action(accept, choice)).applied, true);
  const replay = await read();
  assert.equal(replay.messages.filter(message => message.text.startsWith('Your equipment change is confirmed:')).length, 1);
  assert.equal(refundRows().length, 1);
  assert.equal((await readWallet()).filter(credit => credit.remaining > 0).length, 1);
  assert.equal(sessions.size, initialSessionCount, 'A downgrade must not open another Checkout session');
  console.log('PASS paired mixed-funded downgrade: £5 refunded to the original payment, £2 of previously spent credit restored once, and stock converts after the exact Manager acknowledgement.');
}

async function qualifyMixedFundedCancellation(siteBackend, managerBackend, seed, inspect, call, provider) {
  const { payments, syntheticRefunds } = provider;
  const website = siteBackend.client, manager = managerBackend.client;
  const itemId = await manager.mutation(seed, { name: 'Mixed-funded cancellation camera' });
  const alternateId = await manager.mutation(seed, { name: 'Unused cancellation alternative' });
  const paymentIntentId = 'pi_synthetic_mixed_cancellation_original';
  const token = 'synthetic-mixed-cancellation-renter';
  const rental = await website.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: itemId, newManagerId: alternateId, paymentIntentId, renterToken: token,
  });
  const booking = { bookingId: rental.bookingId };
  const renter = { ...booking, token };
  const oldCreditId = await website.mutation(makeFunctionReference('cross_stock_fixture:seedMixedBookingFunding'), { ...booking, credit: 4 });
  await website.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), booking);
  await website.mutation(makeFunctionReference('cross_stock_fixture:advanceRevision'), booking);
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  assert.equal((await deliver()).ok, true);
  payments.set(paymentIntentId, { id: paymentIntentId, status: 'succeeded', currency: 'gbp', amount_received: 600, metadata: { bookingId: rental.bookingId } });
  const project = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const mirror = async () => (await manager.query(inspect, {})).reservations.find(row => row.hygglo_order_id === rental.bookingId);
  const wallet = async () => (await website.query(makeFunctionReference('accountCredits:history'), {
    token, paginationOpts: { cursor: null, numItems: 10 },
  })).page;
  const probeStock = suffix => call({ operation: 'acquire', args: {
    requestId: 'mixed-funding-cancellation-' + suffix, items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  const before = await project();
  assert.equal(before.status, 'confirmed');
  assert.deepEqual(before.rentalRevenue, { version: 1, currency: 'GBP', complete: true, cashPence: 600, creditPence: 400 });
  assert.deepEqual((await mirror()).site_rental_revenue, before.rentalRevenue);
  const context = await website.query(makeFunctionReference('rentalRequests:context'), renter);
  assert.equal(context.cancellationKind, 'full_refund');
  await website.mutation(makeFunctionReference('rentalRequests:submit'), {
    ...renter, requestId: 'paired-mixed-funding-cancellation', kind: 'cancel', detail: 'Please cancel my rental under the signed terms.',
    displayedCancellationKind: context.cancellationKind, displayedCancellationVersion: context.cancellationTermsVersion,
  });
  const { page: [request] } = await website.query(makeFunctionReference('rentalRequests:list'), {
    ...renter, paginationOpts: { cursor: null, numItems: 10 },
  });
  const approve = makeFunctionReference('rentalRequests:approveAndApply');
  const decision = { ...booking, token: 'synthetic-test-admin-only', id: request._id, note: 'Agreed to refund the card payment and restore account credit.' };
  const refunds = () => [...syntheticRefunds.values()].filter(refund => refund.payment_intent === paymentIntentId);
  assert.equal((await website.action(approve, decision)).status, 'processing');
  assert.equal(refunds().length, 1);
  const [refund] = refunds();
  assert.equal(refund.amount, 600);
  assert.equal((await project()).status, 'confirmed');
  assert.equal((await wallet()).filter(credit => credit.remaining > 0).length, 0);
  assert.equal((await probeStock('processing')).status, 'capacity_conflict');

  refund.status = 'succeeded';
  assert.equal((await website.action(approve, decision)).status, 'applied');
  const after = await project();
  assert.equal(after.status, 'cancelled');
  assert.deepEqual(after.rentalRevenue, { version: 1, currency: 'GBP', complete: true, cashPence: 0, creditPence: 0 });
  const credits = await wallet();
  assert.equal(credits.find(credit => credit.id === oldCreditId).remaining, 0);
  assert.deepEqual(credits.filter(credit => credit.remaining > 0).map(credit => [credit.amount, credit.remaining]), [[4, 4]]);
  assert.equal((await probeStock('before-callback')).status, 'capacity_conflict');
  assert.equal((await deliver()).ok, true);
  const cancelledMirror = await mirror();
  assert.equal(cancelledMirror.status, 'cancelled');
  assert.deepEqual(cancelledMirror.site_rental_revenue, after.rentalRevenue);
  assert.equal(cancelledMirror.net_to_owner_gbp, 0);
  assert.equal((await manager.action(makeFunctionReference('cross_stock_fixture:convert'), { booking: before })).receipts[0].outcome, 'stale');
  assert.equal((await probeStock('released')).status, 'confirmed');
  assert.equal((await website.action(approve, decision)).status, 'applied');
  assert.equal(refunds().length, 1);
  assert.equal((await wallet()).filter(credit => credit.remaining > 0).length, 1);
  assert.equal((await project()).revision, after.revision);
  console.log('PASS paired mixed-funded cancellation: £6 original card refund, £4 credit restoration, zero retained rental revenue and one stock release.');
}

async function qualifyRenterCancellation(siteBackend, managerBackend, seed, inspect, call, provider, policy) {
  const { payments, syntheticRefunds } = provider;
  const refundCount = syntheticRefunds.size;
  const website = siteBackend.client;
  const manager = managerBackend.client;
  const creditCancellation = policy === 'store_credit';
  const nearPickup = policy === 'no_refund';
  const cardRefund = policy === 'full_refund';
  const token = 'synthetic-confirmed-cancellation-' + policy;
  const adminToken = 'synthetic-test-admin-only';
  const paymentIntentId = 'pi_synthetic_confirmed_cancellation_' + policy;
  const itemId = await manager.mutation(seed, { name: 'Paid cancellation camera' });
  const alternativeId = await manager.mutation(seed, { name: 'Unused cancellation alternative' });
  const rental = await website.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: itemId, newManagerId: alternativeId, renterToken: token, paymentIntentId, creditCancellation, nearPickup,
  });
  const booking = { bookingId: rental.bookingId };
  payments.set(paymentIntentId, {
    id: paymentIntentId, status: 'succeeded', currency: 'gbp', amount_received: 1000, metadata: { bookingId: rental.bookingId },
  });
  const project = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const websiteStock = async () => (await website.query(makeFunctionReference('availability:forCart'), { items: [rental.item] }))[rental.item.listingId];
  const probeStock = phase => call({ operation: 'acquire', args: {
    requestId: 'confirmed-cancellation-stock-' + policy + '-' + phase,
    items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  await website.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), booking);
  await website.mutation(makeFunctionReference('cross_stock_fixture:advanceRevision'), booking);
  assert.equal((await deliver()).ok, true);
  const original = await project();
  assert.equal(original.status, 'confirmed');
  assert.equal((await websiteStock()).ok, false);
  assert.equal((await probeStock('before')).status, 'capacity_conflict');
  const originalMirror = (await manager.query(inspect, {})).reservations.find(row => row.hygglo_order_id === rental.bookingId);
  assert.equal(originalMirror.status, 'confirmed');

  const submit = makeFunctionReference('rentalRequests:submit');
  if (nearPickup) await assert.rejects(website.mutation(submit, {
    ...booking, token, requestId: 'stale-cancellation-entitlement', kind: 'cancel',
    detail: 'Please cancel my confirmed rental under its accepted terms.',
    displayedCancellationKind: 'store_credit', displayedCancellationVersion: '2026-11-v34',
  }), /Cancellation options changed/);
  await website.mutation(submit, {
    ...booking, token, requestId: 'confirmed-cancellation-' + policy.replace('_', '-'), kind: 'cancel',
    detail: 'Please cancel my confirmed rental under its accepted terms.',
    displayedCancellationKind: policy, displayedCancellationVersion: cardRefund ? '2026-10-v10' : '2026-11-v34',
  });
  const { page: [request] } = await website.query(makeFunctionReference('rentalRequests:list'), {
    ...booking, token, paginationOpts: { cursor: null, numItems: 10 },
  });
  assert.equal(request.cancellationKindAtRequest, policy);
  const command = makeFunctionReference('checkout:cancelByAdmin');
  const args = { ...booking, token: adminToken, changeRequestId: request._id, expectedCancellationKind: policy };
  await assert.rejects(website.action(command, args), /approved/i);
  assert.equal(syntheticRefunds.size, refundCount);
  await website.mutation(makeFunctionReference('rentalRequests:review'), {
    ...booking, token: adminToken, id: request._id, decision: 'approved', note: 'Cancellation and policy settlement approved.',
  });
  if (cardRefund) {
    await assert.rejects(website.action(command, args), /Cancellation settlement is processing/);
    const [refund] = [...syntheticRefunds.values()].filter(row => row.payment_intent === paymentIntentId);
    assert.equal(syntheticRefunds.size, refundCount + 1);
    assert.equal(refund.amount, 1000);
    assert.equal((await project()).status, 'confirmed');
    assert.equal((await websiteStock()).ok, false);
    assert.equal((await probeStock('refund-pending')).status, 'capacity_conflict');

    refund.status = 'succeeded';
  }
  const result = await website.action(command, args);
  assert.equal(result.mode, creditCancellation ? 'credit' : cardRefund ? 'refund' : 'no_refund');
  assert.equal(result.refundAmount, cardRefund ? 10 : 0);
  assert.equal(result.creditAmount, creditCancellation ? 10 : 0);
  const terminal = await project();
  assert.equal(terminal.status, 'cancelled');
  assert.equal((await websiteStock()).ok, true);
  assert.equal((await probeStock('before-manager')).status, 'capacity_conflict');
  assert.equal((await deliver()).ok, true);
  const mirror = (await manager.query(inspect, {})).reservations.find(row => row._id === originalMirror._id);
  assert.equal(mirror.status, 'cancelled');
  assert.equal(mirror.site_revision, terminal.revision);
  assert.equal((await manager.action(makeFunctionReference('cross_stock_fixture:convert'), { booking: original })).receipts[0].outcome, 'stale');
  assert.equal((await probeStock('released')).status, 'confirmed');
  const duplicate = await website.action(command, args);
  assert.equal(duplicate.refundAmount, result.refundAmount);
  assert.equal(duplicate.creditAmount, result.creditAmount);
  assert.equal((await project()).revision, terminal.revision);
  assert.equal(syntheticRefunds.size, refundCount + (cardRefund ? 1 : 0));
  if (!cardRefund) {
    const { page: credits } = await website.query(makeFunctionReference('accountCredits:history'), {
      token, paginationOpts: { cursor: null, numItems: 10 },
    });
    assert.deepEqual(credits.map(({ amount, remaining }) => [amount, remaining]), creditCancellation ? [[10, 10]] : []);
    assert.deepEqual(terminal.rentalRevenue, { version: 1, currency: 'GBP', complete: true, cashPence: 1000, creditPence: 0 });
    assert.deepEqual(mirror.site_rental_revenue, terminal.rentalRevenue);
    assert.equal(mirror.net_to_owner_gbp, 10);
    console.log(creditCancellation
      ? 'PASS paired credit-only cancellation: stock is released, one £10 credit is issued, and the original £10 cash remains recorded once in Manager.'
      : 'PASS paired late renter cancellation: stale credit choice rejected, both systems release stock without credit or refund, original cash retained.');
  } else console.log('PASS paired confirmed renter cancellation: exact pending refund preserves both reservations, success releases both, and replay cannot duplicate the refund or restore stock.');
}

async function runAdminCancellationCalendar(siteBackend, managerBackend, seed, inspect, call, provider) {
  const { payments, syntheticRefunds } = provider;
  const website = siteBackend.client;
  const manager = managerBackend.client;
  const token = 'synthetic-admin-cancellation-renter';
  const adminToken = 'synthetic-test-admin-only';
  const paymentIntentId = 'pi_synthetic_admin_cancellation';
  const [itemId, alternativeId] = await Promise.all([
    manager.mutation(seed, { name: 'Admin cancellation camera' }),
    manager.mutation(seed, { name: 'Unused admin cancellation alternative' }),
  ]);
  const rental = await website.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: itemId, newManagerId: alternativeId, renterToken: token, paymentIntentId, nearPickup: true,
  });
  const booking = { bookingId: rental.bookingId };
  payments.set(paymentIntentId, {
    id: paymentIntentId, status: 'succeeded', currency: 'gbp', amount_received: 1000, metadata: { bookingId: rental.bookingId },
  });
  const project = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const websiteStock = async () => (await website.query(makeFunctionReference('availability:forCart'), { items: [rental.item] }))[rental.item.listingId];
  const probeStock = phase => call({ operation: 'acquire', args: {
    requestId: 'admin-cancellation-stock-' + phase,
    items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  await website.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), booking);
  await website.mutation(makeFunctionReference('cross_stock_fixture:advanceRevision'), booking);
  assert.equal((await deliver()).ok, true);
  const original = await project();
  assert.equal(original.status, 'confirmed');
  assert.equal((await websiteStock()).ok, false);
  assert.equal((await probeStock('before')).status, 'capacity_conflict');
  const originalMirror = (await manager.query(inspect, {})).reservations.find(row => row.hygglo_order_id === rental.bookingId);
  assert.equal(originalMirror.status, 'confirmed');

  const command = makeFunctionReference('checkout:cancelByAdmin');
  const adminArgs = { ...booking, token: adminToken, expectedCancellationKind: 'no_refund', reason: 'One-off customer service refund',
    adminSettlement: { requestId: 'admin-cancellation-override-001', choice: 'refund', rentalRefundPence: 650 },
  };
  const refundsBefore = syntheticRefunds.size;
  await assert.rejects(website.action(command, { ...adminArgs, token }), /unauthorized/i);
  assert.equal((await project()).status, 'confirmed');
  assert.equal(syntheticRefunds.size, refundsBefore);
  await assert.rejects(website.action(command, adminArgs), /Cancellation settlement is processing/);
  const [refund] = [...syntheticRefunds.values()].filter(row => row.payment_intent === paymentIntentId);
  assert.equal(syntheticRefunds.size, refundsBefore + 1);
  assert.equal(refund.amount, 650);
  const status = () => website.query(makeFunctionReference('cancellationRecovery:adminSettlementStatus'), { ...booking, token: adminToken });
  const renterStatus = () => website.query(makeFunctionReference('cancellationRecovery:renterStatus'), { ...booking, token });
  const waiting = await status();
  assert.equal(waiting.state, 'refund_pending');
  assert.equal(waiting.rentalRefundPence, 650);
  assert.equal(waiting.creditPence, 0);
  assert.deepEqual(waiting.refunds.map(row => row.status), ['pending']);
  assert.deepEqual(await renterStatus(), {
    status: 'processing', settledBooking: { refundPence: 650, creditPence: 0, refundState: 'processing', holdState: 'released' },
  });
  const terminal = await project();
  assert.equal(terminal.status, 'cancelled');
  assert.equal(terminal.rentalRevenue.complete, false, 'A pending provider refund cannot be reported as settled rental cash');
  assert.equal((await websiteStock()).ok, true);
  assert.equal((await probeStock('before-manager')).status, 'capacity_conflict');
  assert.equal((await deliver()).ok, true);
  const mirror = async () => (await manager.query(inspect, {})).reservations.find(row => row._id === originalMirror._id);
  assert.equal((await mirror()).status, 'cancelled');
  assert.equal((await mirror()).site_revision, terminal.revision);
  assert.equal((await manager.action(makeFunctionReference('cross_stock_fixture:convert'), { booking: original })).receipts[0].outcome, 'stale');
  assert.equal((await probeStock('released-pending-refund')).status, 'confirmed');

  refund.status = 'succeeded';
  const retry = makeFunctionReference('checkout:retryAdminCancellation');
  const retryArgs = { ...booking, token: adminToken, confirmed: true };
  const result = await website.action(retry, retryArgs);
  assert.equal(result.refundAmount, 6.50);
  assert.equal((await status()).state, 'settled');
  assert.deepEqual((await status()).refunds.map(row => row.status), ['succeeded']);
  assert.deepEqual(await renterStatus(), { status: 'succeeded', settlement: { refundPence: 650, creditPence: 0, unpaid: false } });
  const settled = await project();
  assert.equal(settled.status, 'cancelled');
  assert.ok(settled.revision > terminal.revision);
  assert.deepEqual(settled.rentalRevenue, { version: 1, complete: true, currency: 'GBP', cashPence: 350, creditPence: 0 });
  assert.equal((await deliver()).ok, true);
  assert.equal((await mirror()).status, 'cancelled');
  assert.equal((await mirror()).site_revision, settled.revision);
  assert.deepEqual((await mirror()).site_rental_revenue, settled.rentalRevenue);
  assert.equal((await website.action(retry, retryArgs)).already, true);
  assert.equal((await project()).revision, settled.revision);
  assert.equal(syntheticRefunds.size, refundsBefore + 1);
  console.log('PASS paired admin cancellation override: late partial refund resumes once, releases stock in both systems, and records £3.50 in retained rental revenue.');
}

async function runPaidItemRemovalCalendar(siteBackend, managerBackend, seed, inspect, call, provider) {
  const { payments, syntheticRefunds } = provider;
  const website = siteBackend.client;
  const manager = managerBackend.client;
  const token = 'synthetic-removal-renter';
  const adminToken = 'synthetic-test-admin-only';
  const paymentIntentId = 'pi_synthetic_partial_item_removal';
  const [removedItemId, retainedItemId] = await Promise.all([
    manager.mutation(seed, { name: 'Camera removed from booking' }),
    manager.mutation(seed, { name: 'Lens retained on booking' }),
  ]);
  const rental = await website.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: removedItemId, newManagerId: retainedItemId, renterToken: token, paymentIntentId, bookBoth: true, newPrice: 15,
  });
  const booking = { bookingId: rental.bookingId };
  payments.set(paymentIntentId, {
    id: paymentIntentId, status: 'succeeded', currency: 'gbp', amount_received: 2500, metadata: { bookingId: rental.bookingId },
  });
  const project = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const probeStock = (phase, itemId) => call({ operation: 'acquire', args: {
    requestId: 'item-removal-stock-' + phase,
    items: [{ itemId, start: rental.start, returnAt: rental.returnAt, quantity: 1 }],
  } });
  const websiteStock = () => website.query(makeFunctionReference('availability:forCart'), {
    items: [rental.item, { ...rental.item, listingId: rental.newId }],
  });
  await website.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), booking);
  await website.mutation(makeFunctionReference('cross_stock_fixture:advanceRevision'), booking);
  assert.equal((await deliver()).ok, true);
  const original = await project();
  const capacityWindow = ({ reservationId, ...window }) => window;
  const originalLensWindow = original.physicalReservations.find(row => row.rmv2ItemId === retainedItemId);
  assert.ok(originalLensWindow);
  const originalMirror = (await manager.query(inspect, {})).reservations.find(row => row.hygglo_order_id === rental.bookingId);
  assert.equal(originalMirror.status, 'confirmed');
  assert.equal(originalMirror.site_item_windows.length, 2);

  const preview = makeFunctionReference('rentalSwapState:previewBasketForAdmin');
  const args = { ...booking, token: adminToken, changes: [{ lineIndex: 0, action: 'remove' }] };
  const invalid = await website.query(preview, { ...args, changes: [...args.changes, { lineIndex: 1, action: 'remove' }] });
  assert.equal(invalid.ok, false, 'Removing all equipment must use full rental cancellation');
  const quote = await website.query(preview, args);
  assert.equal(quote.ok, true, quote.error);
  assert.equal(quote.quote.deltaPence, -1000);
  const swapId = await website.mutation(makeFunctionReference('rentalSwapState:proposeBasket'), {
    ...args, requestId: 'paired-paid-item-removal-001', quoteSnapshot: quote.quoteSnapshot, confirmed: true,
  });
  assert.ok(![...syntheticRefunds.values()].some(row => row.payment_intent === paymentIntentId));
  const accept = makeFunctionReference('rentalSwapPayments:accept');
  const acceptance = { token, id: swapId, expectedDeltaPence: -1000, confirmed: true };
  assert.equal((await website.action(accept, acceptance)).status, 'pending');
  const [refund] = [...syntheticRefunds.values()].filter(row => row.payment_intent === paymentIntentId);
  assert.equal(refund.amount, 1000);
  const pendingStock = await websiteStock();
  assert.equal(pendingStock[rental.item.listingId].ok, false);
  assert.equal(pendingStock[rental.newId].ok, false);
  assert.equal((await probeStock('pending-camera', removedItemId)).status, 'capacity_conflict');
  assert.equal((await probeStock('pending-lens', retainedItemId)).status, 'capacity_conflict');
  assert.equal((await project()).lineItems.length, 2);

  refund.status = 'succeeded';
  assert.equal((await website.action(accept, acceptance)).applied, true);
  const revised = await project();
  assert.equal(revised.status, 'confirmed');
  assert.equal(revised.subtotal, 15);
  assert.equal(revised.total, original.total, 'Gross collected is retained for refund accounting');
  assert.deepEqual(revised.physicalReservations.map(capacityWindow), [capacityWindow(originalLensWindow)]);
  assert.equal((await probeStock('before-ack-camera', removedItemId)).status, 'capacity_conflict');
  assert.equal((await deliver()).ok, true);
  const mirror = (await manager.query(inspect, {})).reservations.find(row => row._id === originalMirror._id);
  assert.equal(mirror.status, 'confirmed');
  assert.deepEqual(mirror.site_item_windows, originalMirror.site_item_windows.filter(item => item.item_id === retainedItemId));
  const appliedStock = await websiteStock();
  assert.equal(appliedStock[rental.item.listingId].ok, true);
  assert.equal(appliedStock[rental.newId].ok, false);
  assert.equal((await manager.action(makeFunctionReference('cross_stock_fixture:convert'), { booking: original })).receipts[0].outcome, 'stale');
  assert.equal((await probeStock('released-camera', removedItemId)).status, 'confirmed');
  assert.equal((await probeStock('preserved-lens', retainedItemId)).status, 'capacity_conflict');
  const swap = await website.query(makeFunctionReference('cross_stock_fixture:inspectSwap'), { ...booking, swapId });
  assert.equal(swap.receipt.deliveryState, 'acknowledged');
  assert.equal(swap.booking.activeItemSwapId, undefined);
  await assert.rejects(website.action(accept, { ...acceptance, expectedDeltaPence: -900 }), /quote changed/);
  await assert.rejects(website.action(accept, { ...acceptance, useAccountCredit: true }), /different account-credit choice/);
  assert.equal((await website.action(accept, acceptance)).applied, true);
  assert.equal([...syntheticRefunds.values()].filter(row => row.payment_intent === paymentIntentId).length, 1);
  console.log('PASS paired partial equipment cancellation: after one refund and the exact Manager acknowledgement only the removed item can be booked again.');
}

async function runDateTransfer(siteBackend, managerBackend, seed, inspect, send) {
  assert(offline, 'Date transfer qualification uses only isolated loopback runtimes');
  const phases = [];
  const syncSecret = 'synthetic-sync-secret';
  const managerUrl = managerBackend.site.replace('/shared-stock', '/booking-sync');
  let loseCommit = true;
  syncProxy = http.createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/dbcinema/booking-sync');
      assert.equal(req.headers['x-dbcinema-sync-token'], syncSecret);
      let payload = '';
      for await (const chunk of req) { payload += chunk; if (payload.length > 100000) throw Error('Synthetic date transfer is too large'); }
      const { phase } = JSON.parse(payload).booking.dateStockTransfer;
      const upstream = await fetch(managerUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': req.headers['x-dbcinema-sync-token'] }, body: payload });
      const receipt = await upstream.json();
      phases.push({ phase, receipt, status: upstream.status });
      if (phase === 'commit' && loseCommit && receipt.outcome === 'applied') { loseCommit = false; res.destroy(); return; }
      res.writeHead(upstream.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(receipt));
    } catch (error) { res.writeHead(502); res.end(String(error)); }
  });
  await new Promise(resolve => syncProxy.listen(0, '127.0.0.1', resolve));
  const proxyUrl = `http://127.0.0.1:${syncProxy.address().port}/dbcinema/booking-sync`;
  for (const [key, value] of [['DBCINEMA_DATE_STOCK_TRANSFER_ENABLED', 'true'], ['RMV2_OUTBOUND_ENABLED', 'true'], ['RMV2_WEBHOOK_URL', 'https://synthetic.convex.site/dbcinema/booking-sync'], ['RMV2_WEBHOOK_SECRET', syncSecret], ['SYNTHETIC_DATE_TRANSFER_PROXY', proxyUrl]])
    await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  const itemId = await managerBackend.client.mutation(seed, {});
  const newManagerId = await managerBackend.client.mutation(seed, {});
  const { bookingId, start, returnAt } = await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), { oldManagerId: itemId, newManagerId });
  await run(managerBackend.cli, ['env', 'set', 'DBCINEMA_DATE_STOCK_TRANSFER_ENABLED', 'true'], { cwd: managerBackend.dir, env: managerBackend.env });
  const expectedSnapshot = await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:seedDateTransferSource'), { bookingId });
  const original = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:projectFirstImport'), { booking: bookingId });
  assert.equal(original.verification.documentsApproved, true, 'The fixture must represent a qualifying confirmed handover');
  const importResult = await fetch(managerUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': syncSecret }, body: JSON.stringify({ booking: original }) });
  assert.equal(importResult.status, 200, await importResult.clone().text());
  assert.equal((await importResult.json()).outcome, 'applied', 'The original booking is imported through the actual Manager route');
  const day = 86_400_000, oldDate = Math.floor(start / day) * day, targetDate = oldDate + day * 2;
  const originalStart = start;
  const result = await siteBackend.client.mutation(makeFunctionReference('rentalOperations:reschedule'), { token: 'synthetic-test-admin-only', bookingId, start: targetDate, reason: 'Agreed to move the synthetic collection', expectedSnapshot });
  const state = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectDateTransfer'), { bookingId, operationId: result.operationId });
  const transferId = (await state()).transfer._id;
  const process = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:processDateTransfer'), { transferId });
  const managerBooking = async () => (await managerBackend.client.query(inspect, {})).reservations.find(row => row.hygglo_order_id === bookingId);
  const attemptWindow = (requestId, from) => siteBackend.client.action(send, { request: { operation: 'acquire', args: { requestId, items: [{ itemId, start: from, returnAt: from + (returnAt - start), quantity: 1 }] } }, site: managerBackend.site, loseResponse: false });
  await process();
  assert.deepEqual(phases.map(entry => entry.receipt.outcome), ['date_transfer_prepared'], JSON.stringify(phases));
  assert.equal((await state()).booking.lineItems[0].start, oldDate);
  assert.equal((await state()).reservations.filter(row => row.status === 'hold').length, 1);
  assert.equal((await managerBooking()).site_revision, 7);
  assert.equal((await attemptWindow('date-transfer-competing-old-window', originalStart)).status, 'capacity_conflict');
  assert.equal((await attemptWindow('date-transfer-competing-new-window', originalStart + day * 2)).status, 'capacity_conflict');
  await process();
  const ready = await state();
  assert.equal(ready.transfer.status, 'commit_pending', JSON.stringify({ status: ready.transfer.status, reason: ready.transfer.safeError, stored: ready.transfer.deltaWindows, holds: ready.reservations.filter(row => row.status === 'hold'), phases }));
  await process();
  assert.deepEqual(phases.map(entry => entry.receipt.outcome), ['date_transfer_prepared', 'applied']);
  assert.equal((await managerBooking()).site_revision, 8);
  assert.equal((await state()).booking.lineItems[0].start, oldDate, 'Lost commit response preserves website booking dates');
  assert.equal((await state()).transfer.status, 'commit_pending');
  await siteBackend.client.mutation(makeFunctionReference('rentalOperations:resumeDateStockTransfer'), { token: 'synthetic-test-admin-only', bookingId, operationId: result.operationId });
  await process();
  assert.deepEqual(phases.map(entry => entry.receipt.outcome), ['date_transfer_prepared', 'applied', 'unchanged']);
  assert.deepEqual(phases[2].receipt.dateStockTransferAcknowledgement, phases[1].receipt.dateStockTransferAcknowledgement);
  const final = await state();
  assert.equal(final.transfer.status, 'committed');
  assert.equal(final.booking.lineItems[0].start, targetDate);
  assert.equal(final.booking.rmv2DeliveredRevision, 8);
  const liveReservations = final.reservations.filter(row => row.status !== 'cancelled');
  assert.equal(liveReservations.length, 1);
  assert.equal(liveReservations[0].start, originalStart + day * 2);
  assert.equal((await attemptWindow('date-transfer-released-old-window', originalStart)).status, 'confirmed');
  assert.equal((await attemptWindow('date-transfer-final-new-window', originalStart + day * 2)).status, 'capacity_conflict');
  console.log('PASS paired date transfer: both stock windows protected on prepare, exact unchanged receipt repairs lost commit response, and only the old window is released.');

  const conflictTarget = targetDate + day * 2;
  const external = await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'), { itemId, date: new Date(conflictTarget).toISOString().slice(0, 10) });
  const reviewed = await siteBackend.client.query(makeFunctionReference('rentalOperations:details'), { token: 'synthetic-test-admin-only', bookingId });
  const rejected = await siteBackend.client.mutation(makeFunctionReference('rentalOperations:reschedule'), {
    token: 'synthetic-test-admin-only', bookingId, start: conflictTarget,
    reason: 'Manager knows about a competing booking on these dates', expectedSnapshot: reviewed.controlsSnapshot,
  });
  const rejectedState = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectDateTransfer'), { bookingId, operationId: rejected.operationId });
  const staged = await rejectedState();
  assert.equal(staged.reservations.filter(row => row.status === 'hold').length, 1);
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:processDateTransfer'), { transferId: staged.transfer._id });
  assert.deepEqual(phases.slice(3).map(entry => [entry.phase, entry.receipt.outcome]), [['prepare', 'ignored'], ['abort', 'date_transfer_aborted']], JSON.stringify(phases.slice(3)));
  assert.equal(phases[3].receipt.reason, 'date_transfer_capacity_conflict');
  const aborted = await rejectedState();
  assert.equal(aborted.transfer.status, 'aborted');
  assert.equal(aborted.transfer.receipt.state, 'aborted');
  assert.equal(aborted.booking.lineItems[0].start, targetDate);
  assert.equal(aborted.booking.activeDateStockTransferId, undefined);
  assert.equal(aborted.reservations.filter(row => row.status === 'hold').length, 0);
  assert.equal((await managerBooking()).site_revision, 8);
  assert.equal((await attemptWindow('date-transfer-keeps-existing-window', originalStart + day * 2)).status, 'capacity_conflict');
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'), { reservationId: external });
  assert.equal((await attemptWindow('date-transfer-failed-window-released', originalStart + day * 4)).status, 'confirmed');
  console.log('PASS paired date transfer conflict: Manager rejects the new dates and acknowledges abort; only the provisional hold is removed, with confirmed dates preserved in both apps.');

  const [mixedCamera, mixedLens] = await Promise.all([
    managerBackend.client.mutation(seed, { name: 'Camera in mixed-date reschedule' }),
    managerBackend.client.mutation(seed, { name: 'Lens in mixed-date reschedule' }),
  ]);
  const mixedToken = 'synthetic-mixed-dates-renter';
  const mixed = await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: mixedCamera, newManagerId: mixedLens, renterToken: mixedToken, bookBoth: true, mixedHandover: true,
  });
  const mixedIdentity = { bookingId: mixed.bookingId };
  const renter = { ...mixedIdentity, token: mixedToken };
  const admin = { ...mixedIdentity, token: 'synthetic-test-admin-only' };
  const website = siteBackend.client;
  await website.action(makeFunctionReference('cross_stock_fixture:seedDateTransferSource'), mixedIdentity);
  const originalMixed = await website.query(makeFunctionReference('cross_stock_fixture:projectFirstImport'), { booking: mixed.bookingId });
  const importedMixed = await fetch(managerUrl, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': syncSecret }, body: JSON.stringify({ booking: originalMixed }),
  });
  assert.equal((await importedMixed.json()).outcome, 'applied');
  const readMixed = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), mixedIdentity);
  const readMixedMirror = async () => (await managerBackend.client.query(inspect, {})).reservations.find(row => row.hygglo_order_id === mixed.bookingId);
  const readRequests = async () => (await website.query(makeFunctionReference('rentalRequests:list'), {
    ...renter, paginationOpts: { cursor: null, numItems: 10 },
  })).page;
  const mixedOriginalMirror = await readMixedMirror();
  const receiptCountBefore = phases.length;
  const requestMove = async (offset, suffix) => {
    const start = mixed.item.start + offset * day;
    const reason = 'Production needs another collection date';
    const preview = await website.query(makeFunctionReference('rentalOperations:renterReschedulePreview'), { ...renter, start, reason });
    assert.equal(preview.ok, true, preview.reason);
    assert.equal(preview.end, start + 2 * day, 'Renter preview preserves the later lens return');
    const proposal = { ...renter, requestId: 'mixed-renter-date-request-' + suffix, kind: 'dates', detail: reason,
      proposedStart: start, displayedDatePreview: { end: preview.end, snapshot: preview.controlsSnapshot } };
    const submit = makeFunctionReference('rentalRequests:submit');
    await assert.rejects(website.mutation(submit, { ...proposal, displayedDatePreview: { ...proposal.displayedDatePreview, end: preview.end - day } }), /review the new return date/i);
    const sent = await website.mutation(submit, proposal);
    assert.equal((await website.mutation(submit, proposal)).messageId, sent.messageId);
    return (await readRequests()).find(row => row.requestedStart === start);
  };
  const approve = makeFunctionReference('rentalRequests:approveAndApply');
  const decline = makeFunctionReference('rentalRequests:review');
  const rejectedMixed = await requestMove(4, 'declined');
  const rejection = { ...admin, id: rejectedMixed._id, decision: 'declined', note: 'The production schedule cannot move that week.' };
  const refused = await website.mutation(decline, rejection);
  assert.equal((await website.mutation(decline, rejection)).messageId, refused.messageId);
  await assert.rejects(website.action(approve, { ...admin, id: rejectedMixed._id, note: 'Attempt to revive the closed request' }), /already been reviewed/i);
  assert.equal((await readRequests()).find(row => row._id === rejectedMixed._id).status, 'declined');
  assert.deepEqual((await readMixed()).lineItems, originalMixed.lineItems);
  assert.deepEqual(await readMixedMirror(), mixedOriginalMirror);
  assert.equal(phases.length, receiptCountBefore, 'Declining sends no stock transfer to Rental Manager');

  const approvedMixed = await requestMove(6, 'approved');
  const approvalArgs = { ...admin, id: approvedMixed._id, note: 'Agreed to move both items to the requested dates.' };
  await assert.rejects(website.action(approve, { ...approvalArgs, token: mixedToken }), /unauthorized/i);
  assert.equal((await website.action(approve, approvalArgs)).status, 'processing');
  assert.equal((await website.action(approve, approvalArgs)).status, 'processing');
  const mixedDetails = await website.query(makeFunctionReference('rentalOperations:details'), admin);
  const operationId = mixedDetails.dateStockTransfer?.operationId;
  assert.ok(operationId, 'The approved renter request staged its own stock transfer');
  const inspectMixed = () => website.query(makeFunctionReference('cross_stock_fixture:inspectDateTransfer'), { ...mixedIdentity, operationId });
  const { _id: mixedTransferId } = (await inspectMixed()).transfer;
  const processMixed = () => website.action(makeFunctionReference('cross_stock_fixture:processDateTransfer'), { transferId: mixedTransferId });
  await processMixed();
  const mixedPrepared = await inspectMixed();
  assert.equal(mixedPrepared.reservations.filter(row => row.status === 'hold').length, 2);
  const schedule = lines => lines.map(({ start, end, pickupTime, returnTime }) => [start, end, pickupTime, returnTime]);
  assert.deepEqual(schedule(mixedPrepared.booking.lineItems), schedule(originalMixed.lineItems));
  assert.equal(await readMixed(), null, 'The generic sync reader cannot publish an in-flight date transfer');
  assert.deepEqual(await readMixedMirror(), mixedOriginalMirror);
  await processMixed();
  await processMixed();
  assert.deepEqual(phases.slice(receiptCountBefore).map(entry => entry.receipt.outcome), ['date_transfer_prepared', 'applied']);
  const mixedFinal = await readMixed();
  const approvedMirror = await readMixedMirror();
  assert.equal((await inspectMixed()).transfer.status, 'committed');
  assert.equal((await website.action(approve, approvalArgs)).status, 'applied');
  assert.equal((await readRequests()).find(row => row._id === approvedMixed._id).execution.status, 'applied');
  assert.equal(phases.length, receiptCountBefore + 2, 'Approval replay cannot create another transfer');
  const clocks = line => [line.pickupTime, line.returnTime];
  assert.deepEqual(mixedFinal.lineItems.map(clocks), [['09:00', '18:00'], ['11:30', '16:30']]);
  assert.deepEqual(mixedFinal.lineItems.map(({ start, end }) => [start, end]),
    originalMixed.lineItems.map(({ start, end }) => [start + 6 * day, end + 6 * day]));
  const windows = rows => rows.map(row => [row.itemId ?? row.item_id ?? row.rmv2ItemId, row.start, row.end]).sort();
  assert.deepEqual(windows(approvedMirror.site_item_windows), windows(mixedFinal.physicalReservations));
  assert.equal(approvedMirror.site_revision, mixedFinal.revision);
  assert.equal(mixedFinal.total, originalMixed.total);
  console.log('PASS paired renter date decisions: decline and replay never move stock, and approved dates preserve distinct camera and lens pickup and return windows on both systems.');

  const handoverItem = await managerBackend.client.mutation(seed, {});
  const handoverUnused = await managerBackend.client.mutation(seed, {});
  const handoverToken = 'synthetic-linked-handover-renter';
  const handover = await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: handoverItem, newManagerId: handoverUnused, renterToken: handoverToken,
  });
  const handoverIdentity = { bookingId: handover.bookingId };
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:seedDateTransferSource'), handoverIdentity);
  const handoverProjection = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:projectFirstImport'), { booking: handover.bookingId });
  const handoverImported = await fetch(managerUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': syncSecret }, body: JSON.stringify({ booking: handoverProjection }) });
  assert.equal((await handoverImported.json()).outcome, 'applied');
  const renterContext = { ...handoverIdentity, token: handoverToken };
  const handoverRequest = makeFunctionReference('rentalRequests:submit');
  const controls = await siteBackend.client.query(makeFunctionReference('rentalRequests:context'), renterContext);
  const handoverReason = 'Could I return the camera two hours later?';
  const preview = await siteBackend.client.query(makeFunctionReference('rentalOperations:renterHandoverPreview'), {
    ...renterContext, kind: 'return', time: '20:00', lineIndexes: [0], reason: handoverReason,
  });
  assert.equal(preview.ok, true, 'The renter receives an available handover preview');
  const submitted = { ...renterContext, requestId: 'paired-handover-time-change-0001', kind: 'handover',
    detail: handoverReason, handoverKind: 'return', handoverTime: '20:00', handoverLineIndexes: [0],
    displayedHandoverSnapshot: preview.controlsSnapshot,
  };
  await assert.rejects(siteBackend.client.mutation(handoverRequest, { ...submitted, expectedItemKeys: ['other-item'] }), /booked items changed/);
  await siteBackend.client.mutation(handoverRequest, { ...submitted, expectedItemKeys: [controls.items[0].selectionKey] });
  const requestHistory = () => siteBackend.client.query(makeFunctionReference('rentalRequests:list'), {
    ...renterContext, paginationOpts: { cursor: null, numItems: 10 },
  });
  const { page: [request] } = await requestHistory();
  const approval = makeFunctionReference('rentalRequests:approveAndApply');
  const approveTime = () => siteBackend.client.action(approval, {
    ...handoverIdentity, token: 'synthetic-test-admin-only', id: request._id, note: 'Agreed later return for fixture rental',
  });
  const handoverSnapshot = await siteBackend.client.query(makeFunctionReference('rentalOperations:previewHandoverTimes'), {
    ...handoverIdentity, token: 'synthetic-test-admin-only', lineIndexes: [0], kind: 'return', time: '20:00', reason: submitted.detail,
  });
  assert.equal(handoverSnapshot.ok, true, handoverSnapshot.reason);
  const changeTime = () => siteBackend.client.mutation(makeFunctionReference('rentalOperations:changeHandoverTimes'), {
    token: 'synthetic-test-admin-only', ...handoverIdentity, requestId: 'paired-handover-time-change-0001', lineIndexes: [0],
    kind: 'return', time: '20:00', expectedSnapshot: handoverSnapshot.controlsSnapshot, reason: 'Agreed later return for fixture rental',
    changeRequestId: request._id,
  });
  await assert.rejects(changeTime(), /approved/i);
  assert.equal((await approveTime()).status, 'processing');
  const handoverOffer = await changeTime();
  assert.equal(handoverOffer.pending, true);
  assert.equal(handoverOffer.status, 'pending');
  const replayedHandoverOffer = await changeTime();
  for (const field of ['operationId', 'status', 'targetStart', 'targetEnd']) {
    assert.equal(replayedHandoverOffer[field], handoverOffer[field], `Pending handover retries keep the same ${field}`);
  }
  const inspectHandover = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectDateTransfer'), {
    ...handoverIdentity, operationId: handoverOffer.operationId,
  });
  const inspectedHandover = await inspectHandover();
  assert.equal(handoverOffer.targetStart, inspectedHandover.transfer.targetStart);
  assert.equal(handoverOffer.targetEnd, inspectedHandover.transfer.targetEnd);
  const handoverTransferId = inspectedHandover.transfer._id;
  const processHandover = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:processDateTransfer'), { transferId: handoverTransferId });
  loseCommit = true;
  await processHandover();
  await processHandover();
  await processHandover();
  const beforeHandoverAck = await inspectHandover();
  assert.equal((await requestHistory()).page[0].execution.status, 'processing');
  assert.equal(beforeHandoverAck.booking.lineItems[0].returnTime, '18:00');
  assert.equal(beforeHandoverAck.booking.returnTime, undefined);
  await siteBackend.client.mutation(makeFunctionReference('rentalOperations:resumeDateStockTransfer'), {
    token: 'synthetic-test-admin-only', ...handoverIdentity, operationId: handoverOffer.operationId,
  });
  await processHandover();
  assert.equal((await inspectHandover()).booking.lineItems[0].returnTime, '20:00');
  assert.equal((await inspectHandover()).booking.returnTime, '20:00');
  assert.equal((await changeTime()).replayed, true);
  assert.equal((await approveTime()).status, 'applied');
  assert.equal((await requestHistory()).page[0].execution.status, 'applied');
  const handoverMirror = (await managerBackend.client.query(inspect, {})).reservations.find(row => row.hygglo_order_id === handover.bookingId);
  assert.equal(handoverMirror.return_time, '20:00');
  assert.equal(handoverMirror.site_item_windows[0].end, handover.returnAt + 3 * 3600000);
  const pickupPreview = await siteBackend.client.query(makeFunctionReference('rentalOperations:previewHandoverTimes'), {
    token: 'synthetic-test-admin-only', ...handoverIdentity, lineIndexes: [0], kind: 'pickup', time: '10:00',
    reason: 'Agreed later pickup for fixture rental',
  });
  assert.equal(pickupPreview.ok, true, pickupPreview.reason);
  const movePickup = await siteBackend.client.mutation(makeFunctionReference('rentalOperations:changePickupTime'), {
    token: 'synthetic-test-admin-only', ...handoverIdentity, lineIndex: 0, pickupTime: '10:00', requestId: 'paired-handover-pickup-0001',
    reason: 'Agreed later pickup for fixture rental', expectedSnapshot: pickupPreview.controlsSnapshot,
  });
  assert.equal(movePickup.pending, true);
  const inspectPickup = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectDateTransfer'), {
    ...handoverIdentity, operationId: movePickup.operationId,
  });
  const pickupTransferId = (await inspectPickup()).transfer._id;
  for (let index = 0; index < 3; index++)
    await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:processDateTransfer'), { transferId: pickupTransferId });
  assert.equal((await inspectPickup()).booking.pickupTime, '10:00');
  assert.equal((await inspectPickup()).booking.returnTime, '20:00');
  const pickupMirror = (await managerBackend.client.query(inspect, {})).reservations.find(row => row.hygglo_order_id === handover.bookingId);
  assert.equal(pickupMirror.pickup_time, '10:00');
  assert.equal(pickupMirror.site_item_windows[0].start, handover.start + 3600000);
  console.log('PASS paired renter handover time change: exact item selection, staff approval, original clock until Manager acknowledgement, and one applied request on replay.');

  for (const backend of [siteBackend, managerBackend]) await run(backend.cli, ['env', 'set', 'DBCINEMA_PAID_PENDING_DATE_TRANSFER_ENABLED', 'true'], { cwd: backend.dir, env: backend.env });
  const pendingItem = await managerBackend.client.mutation(seed, {});
  const unusedItem = await managerBackend.client.mutation(seed, {});
  const pending = await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), { oldManagerId: pendingItem, newManagerId: unusedItem });
  const elapsed = await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedPaidDateTransferSource'), { bookingId: pending.bookingId });
  const initial = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:projectFirstImport'), { booking: pending.bookingId });
  const paidItem = (offset = 0) => ({ itemId: pendingItem, start: elapsed.start + offset, returnAt: elapsed.returnAt + offset, quantity: 1 });
  const pendingCall = request => siteBackend.client.action(send, { request, site: managerBackend.site, loseResponse: false });
  const paidClaim = (revision, offset = 0) => pendingCall({ operation: 'acquirePaidBooking', args: {
    requestId: `booking_${pending.bookingId}`, bookingId: pending.bookingId, bookingRevision: revision, verificationState: 'pending', paymentEvidence: initial.paymentEvidence, items: [paidItem(offset)],
  } });
  const contend = (requestId, offset = 0) => pendingCall({ operation: 'acquire', args: { requestId, items: [paidItem(offset)] } });
  assert.equal((await paidClaim(7)).status, 'confirmed');
  const pendingImport = await fetch(managerUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': syncSecret }, body: JSON.stringify({ booking: initial }) });
  assert.equal((await pendingImport.json()).outcome, 'applied');
  const pendingOffset = day * 4;
  const moved = await siteBackend.client.mutation(makeFunctionReference('rentalOperations:reschedule'), {
    token: 'synthetic-test-admin-only', bookingId: pending.bookingId, start: elapsed.pickupDate + pendingOffset,
    reason: 'Correct the elapsed paid pickup', expectedSnapshot: elapsed.expectedSnapshot,
  });
  const inspectPending = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectDateTransfer'), { bookingId: pending.bookingId, operationId: moved.operationId });
  const pendingTransferId = (await inspectPending()).transfer._id;
  const processPending = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:processDateTransfer'), { transferId: pendingTransferId });
  const receiptOffset = phases.length;
  loseCommit = true;
  await processPending();
  assert.equal(phases[receiptOffset]?.receipt.outcome, 'date_transfer_prepared', JSON.stringify(phases.slice(receiptOffset)));
  assert.equal((await contend('date-transfer-paid-source-held')).status, 'capacity_conflict');
  assert.equal((await contend('date-transfer-paid-target-held', pendingOffset)).status, 'capacity_conflict');
  await processPending();
  await processPending();
  assert.equal((await inspectPending()).booking.lineItems[0].start, elapsed.pickupDate);
  await siteBackend.client.mutation(makeFunctionReference('rentalOperations:resumeDateStockTransfer'), { token: 'synthetic-test-admin-only', bookingId: pending.bookingId, operationId: moved.operationId });
  await processPending();
  assert.deepEqual(phases.slice(receiptOffset).map(entry => entry.receipt.outcome), ['date_transfer_prepared', 'applied', 'unchanged']);
  const paidFinal = await inspectPending();
  assert.equal(paidFinal.transfer.status, 'committed');
  assert.equal(paidFinal.booking.status, 'pending_verification');
  assert.equal(paidFinal.booking.rmv2DeliveredRevision, 8);
  assert.equal(paidFinal.reservations.filter(row => row.status === 'hold')[0]?.start, elapsed.start + pendingOffset);
  const paidMirror = (await managerBackend.client.query(inspect, {})).reservations.find(row => row.hygglo_order_id === pending.bookingId);
  assert.equal(paidMirror.status, 'pending_review');
  assert.equal(paidMirror.site_revision, 8);
  assert.equal((await paidClaim(8, pendingOffset)).result.holdsStock, true);
  assert.equal((await contend('date-transfer-paid-source-freed')).status, 'confirmed');
  assert.equal((await contend('date-transfer-paid-target-remains-held', pendingOffset)).status, 'capacity_conflict');
  console.log('PASS paired paid-pending date transfer: both stock windows protected on prepare, exact replay saves a lost commit, only the previous window opens, and no booking confirms early.');
  const activeSetting = 'DBCINEMA_ACTIVE_RETURN_STOCK_TRANSFER_ENABLED';
  for (const backend of [siteBackend, managerBackend])
    await run(backend.cli, ['env', 'set', activeSetting, 'true'], { cwd: backend.dir, env: backend.env });
  const activeItems = await Promise.all(['camera', 'lens'].map((name, index) => managerBackend.client.mutation(seed, { name, quantity: index === 0 ? 2 : 1 })));
  const activeFixture = await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:seedActiveReturn'), { managerItems: activeItems, exactCustody: true });
  const activeBooking = { bookingId: activeFixture.bookingId };
  const projection = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:projectFirstImport'), { booking: activeFixture.bookingId });
  const mirror = (payload = projection) => fetch(managerUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': syncSecret }, body: JSON.stringify({ booking: payload }) });
  const mirroredActive = await mirror();
  assert.equal(mirroredActive.status, 200, await mirroredActive.clone().text());
  assert.equal((await mirroredActive.json()).outcome, 'applied');
  const getActiveManager = async () => (await managerBackend.client.query(inspect, {})).reservations.find(row => row.hygglo_order_id === activeFixture.bookingId);
  const review = await siteBackend.client.query(makeFunctionReference('rentalOperations:details'), { ...activeBooking, token: 'synthetic-test-admin-only' });
  const change = makeFunctionReference('rentalOperations:changeHandoverTimes');
  const changeArgs = { ...activeBooking, token: 'synthetic-test-admin-only', expectedSnapshot: review.controlsSnapshot,
    kind: 'return', time: '20:00', reason: 'Agreed return clock for the collected camera only' };
  await assert.rejects(siteBackend.client.mutation(change, { ...changeArgs, lineIndexes: [1], requestId: 'paired-active-no-custody' }), /custody before changing/);
  const beforeActive = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectPendingStockConfirmation'), activeBooking);
  const activeChange = await siteBackend.client.mutation(change, { ...changeArgs, lineIndexes: [0], requestId: 'paired-active-camera-return' });
  assert.equal(activeChange.pending, true);
  const activeState = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectDateTransfer'), { ...activeBooking, operationId: activeChange.operationId });
  const activeTransferId = (await activeState()).transfer._id;
  const advance = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:processDateTransfer'), { transferId: activeTransferId });
  const activeStartPhase = phases.length;
  await advance();
  assert.equal(phases[activeStartPhase].receipt.outcome, 'date_transfer_prepared', JSON.stringify(phases[activeStartPhase]));
  assert.equal((await getActiveManager()).site_revision, 7);
  assert.deepEqual((await activeState()).booking.lineItems.map(line => line.returnTime), ['17:00', '17:00']);
  await advance();
  loseCommit = true;
  await advance();
  assert.equal(phases[activeStartPhase + 1].receipt.outcome, 'applied', JSON.stringify(phases[activeStartPhase + 1]));
  assert.deepEqual((await activeState()).booking.lineItems.map(line => line.returnTime), ['17:00', '17:00']);
  await siteBackend.client.mutation(makeFunctionReference('rentalOperations:resumeDateStockTransfer'), { ...activeBooking, token: 'synthetic-test-admin-only', operationId: activeChange.operationId });
  await advance();
  const afterActive = await activeState();
  assert.equal(afterActive.transfer.status, 'committed');
  assert.equal(afterActive.transfer.receipt.version, 3);
  assert.equal(afterActive.booking.status, 'active');
  assert.equal(afterActive.booking.pickedUpAt, beforeActive.booking.pickedUpAt);
  assert.deepEqual(afterActive.booking.lineItems.map(line => line.returnTime), ['20:00', '17:00']);
  assert.deepEqual(afterActive.reservations.filter(row => row.status === 'active').map(row => row._id).sort(), beforeActive.reservations.map(row => row._id).sort());
  const activeManager = await getActiveManager();
  assert.equal(activeManager.booking_status, 'active');
  assert.equal(activeManager.order_step, 'DELIVERED');
  assert.equal(activeManager.site_revision, 8);
  assert.deepEqual(activeManager.site_item_windows.map(row => row.returnTime), ['20:00', '17:00']);
  assert.deepEqual(phases[activeStartPhase + 1].receipt.dateStockTransferAcknowledgement, phases[activeStartPhase + 2].receipt.dateStockTransferAcknowledgement);
  assert.deepEqual(activeManager.site_item_handover.map(item => [item.qty, item.handedOver]), [[2, 2], [1, 0]]);
  const camera = activeManager.site_item_handover[0];
  const correction = { requestId: "paired-item-handover-correction", reason: "One unit was recorded in error",
    expectedTotals: activeManager.site_item_handover.map(item => ({ lineInstanceId: item.lineInstanceId, quantity: item.handedOver })),
    items: [{ lineInstanceId: camera.lineInstanceId, quantity: 1 }] };
  const correct = () => siteBackend.client.mutation(makeFunctionReference('bookings:adminSetStatus'), {
    ...activeBooking, token: 'synthetic-test-admin-only', status: 'active', correction,
  });
  await correct();
  await correct();
  const corrected = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:projectFirstImport'), { booking: activeFixture.bookingId });
  assert.equal(corrected.revision, 9);
  assert.deepEqual(corrected.itemHandover.map(item => item.handedOver), [1, 0]);
  assert.equal((await (await mirror(corrected)).json()).outcome, 'applied');
  const correctedMirror = await getActiveManager();
  assert.deepEqual(correctedMirror.site_item_handover.map(item => [item.qty, item.handedOver]), [[2, 1], [1, 0]]);
  assert.deepEqual(correctedMirror.site_item_windows, activeManager.site_item_windows);
  const drawer = await managerBackend.client.query(makeFunctionReference('dashboard:getStatsDrawerData'), { accountSlug: 'dbcinema_web', _bypassMv: true });
  const correctedRow = drawer.active.rentals.find(row => row.calendar_reservation_id === correctedMirror._id);
  assert.deepEqual(correctedRow.website_item_handover, correctedMirror.site_item_handover);
  assert.equal(correctedRow.website_handover_attention, 'pickup_not_recorded',
    'A past uncollected lens needs attention while the collected camera is still within its agreed return window');
  const websiteDashboard = await siteBackend.client.query(makeFunctionReference('analytics:adminSummary'), {
    token:'synthetic-test-admin-only',now:Date.now(),
  });
  const websiteRow = websiteDashboard.ongoing.find(row => row._id === activeFixture.bookingId);
  assert.equal(websiteRow.unrecordedPickupUnits,2,'The website and Manager flag the same outstanding camera and lens after correction.');
  assert.equal(websiteRow.overdue,false,'A missed pickup is separate from the collected camera’s future return.');
  const returnDate = corrected.lineItems[0].returnDate ?? new Date(corrected.lineItems[0].end).toISOString().slice(0, 10);
  const strip = await managerBackend.client.query(makeFunctionReference('calendar:getCalendarStrip'), { accountSlug: 'dbcinema_web', startDate: returnDate, days: 7 });
  const correctedPeriods = strip[0].returns.filter(row => row.reservationId === correctedMirror._id);
  assert.deepEqual(correctedPeriods.flatMap(row => row.itemHandover ?? []).map(item => [item.qty, item.handedOver]), [[2, 1]],
    'Only the collected camera belongs in the return strip. The uncollected lens remains visible in pickup attention.');
  console.log('PASS paired partial handover: Manager shows exact per-line collected counts, correction publishes once, and stock windows stay unchanged.');
  console.log('PASS paired active per-item return timing: no-custody rejection, exact Manager acknowledgement and retry, only selected return changed, and active allocation identifiers preserved.');
}

async function runNoHandover(siteBackend, managerBackend, seed, inspect) {
  const itemId = await managerBackend.client.mutation(seed, {});
  const rental = await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedNoHandover'), { managerItemId: itemId });
  const booking = { bookingId: rental.bookingId };
  const args = { ...booking, token: 'synthetic-test-admin-only' };
  let providerStatus = 'Declined';
  let providerReads = 0;
  syntheticProvider = http.createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== '/v3/session/synthetic-no-handover-session/decision/' || request.headers['x-api-key'] !== 'synthetic-didit-key') {
      response.writeHead(400).end();
      return;
    }
    providerReads++;
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ session_id: 'synthetic-no-handover-session',
      session_kind: 'user', vendor_data: `dbc-booking-${booking.bookingId}`, workflow_id: 'synthetic-didit-workflow',
      contact_details: { email: 'no-show@example.invalid' }, status: providerStatus }));
  });
  await new Promise(resolve => syntheticProvider.listen(0, '127.0.0.1', resolve));
  for (const [key, value] of [
    ['RMV2_WEBHOOK_URL', managerBackend.site.replace('/shared-stock', '/booking-sync')], ['RMV2_WEBHOOK_SECRET', 'synthetic-sync-secret'], ['RMV2_OUTBOUND_ENABLED', 'true'],
    ['SYNTHETIC_DIDIT_ENDPOINT', `http://127.0.0.1:${syntheticProvider.address().port}/v3/session/`], ['DIDIT_ENVIRONMENT', 'sandbox'],
    ['DIDIT_API_KEY', 'synthetic-didit-key'], ['DIDIT_WORKFLOW_ID', 'synthetic-didit-workflow'], ['DIDIT_WEBHOOK_SECRET', 'synthetic-didit-hook'], ['DIDIT_APPLICATION_ID', 'synthetic-didit-app'],
  ]) await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });

  const check = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:checkNoHandover'), args);
  assert.equal(await check(), null, 'Undelivered booking must stop before Didit');
  assert.equal(providerReads, 0);
  const delivery = await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  assert.equal(delivery.ok, true, JSON.stringify(delivery));
  const managerState = () => managerBackend.client.query(inspect, {});
  const before = await managerState();
  const held = before.claims.find(row => row.booking_id === booking.bookingId);
  const mirror = before.reservations.find(row => row.hygglo_order_id === booking.bookingId);
  assert.equal(held.holdsStock, true);
  assert.equal(mirror.status, 'pending_review');
  const managerCalendar = () => managerBackend.client.query(makeFunctionReference('calendar:getCalendarStrip'), { accountSlug: 'dbcinema_web', startDate: mirror.start_date, days: 7 });
  assert.ok((await managerCalendar())[0].pending.some(row => row.reservationId === mirror._id));
  const candidate = await check();
  assert.equal(candidate.allocationFingerprint, held.fingerprint);
  assert.equal(candidate.managerMirrorId, mirror._id);
  assert.equal(candidate.providerStatus, 'Declined');
  providerStatus = 'Approved';
  assert.equal(await check(), null, 'A fresh approval stops no-handover readiness');
  assert.deepEqual(await managerState(), before, 'Inspection does not change stock or the reservation');
  const projection = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  assert.equal(projection.status, 'pending_verification');
  assert.equal(projection.paymentEvidence.paymentIntentId, 'pi_no_show');
  assert.equal(projection.physicalReservations.length, 1);
  console.log('PASS paired no-handover readiness: bound Didit and exact Manager stock inspection while both booking and stock states remain unchanged.');

  providerStatus = 'Declined';
  for (const [backend, key, value] of [
    [siteBackend, 'RENTAL_NO_HANDOVER_CLOSURE_ENABLED', 'enabled'],
    [siteBackend, 'SYNTHETIC_LOSE_NO_HANDOVER_RESPONSE', 'true'],
    [managerBackend, 'DBCINEMA_NO_HANDOVER_RELEASE_ENABLED', 'enabled'],
  ]) await run(backend.cli, ['env', 'set', key, value], { cwd: backend.dir, env: backend.env });
  const command = makeFunctionReference('noHandoverClosure:closeAsAdmin');
  const assessment = () => siteBackend.client.query(makeFunctionReference('noHandoverAssessment:inspect'), args);
  const request = { ...args, decisionId: 'fixture-no-handover-decision-001', reason: 'Confirmed no equipment was picked up.' };
  await assert.rejects(siteBackend.client.action(command, { ...request, token: 'renter-token' }));
  assert.deepEqual((await assessment()).closure, { ready: true, staged: null });
  assert.deepEqual(await siteBackend.client.action(command, request), { closed: false }, 'A lost response must not close the website rental');
  assert.deepEqual((await assessment()).closure.staged, { decisionId: request.decisionId, reason: request.reason });
  const mid = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  assert.equal(mid.status, 'pending_verification');
  assert.equal(mid.physicalReservations.length, 1);
  const closedManager = await managerState();
  const managerClaim = closedManager.claims.find(row => row.booking_id === booking.bookingId);
  const managerMirror = closedManager.reservations.find(row => row.hygglo_order_id === booking.bookingId);
  assert.equal(managerClaim.holdsStock, false);
  assert.equal(managerMirror.booking_status, 'no_handover_closed');
  assert.deepEqual(managerMirror.site_no_handover_receipt, { closureId: request.decisionId, allocationFingerprint: held.fingerprint });
  const active = await managerBackend.client.query(makeFunctionReference('dashboard:getStatsDrawerData'), { accountSlug: 'dbcinema_web', _bypassMv: true });
  assert.ok(!active.active.rentals.some(row => row.calendar_reservation_id === mirror._id));
  for (let attempt = 0; attempt < 30; attempt++) {
    if (!(await managerCalendar()).some(day => day.pending.some(row => row.reservationId === mirror._id))) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(!(await managerCalendar()).some(day => day.pending.some(row => row.reservationId === mirror._id)));
  await assert.rejects(siteBackend.client.action(command, { ...request, decisionId: 'fixture-no-handover-decision-002' }));
  await run(siteBackend.cli, ['env', 'set', '--force', 'SYNTHETIC_LOSE_NO_HANDOVER_RESPONSE', 'false'], { cwd: siteBackend.dir, env: siteBackend.env });
  assert.deepEqual(await siteBackend.client.action(command, request), { closed: true, replayed: false });
  assert.deepEqual(await siteBackend.client.action(command, request), { closed: true, replayed: true });
  const complete = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  assert.equal(complete.status, 'no_handover_closed');
  assert.equal(complete.paymentEvidence.paymentIntentId, 'pi_no_show');
  assert.equal(complete.physicalReservations.length, 0);
  assert.deepEqual(complete.noHandoverReceipt, { closureId: request.decisionId, mirrorId: mirror._id, allocationFingerprint: held.fingerprint });
  assert.deepEqual(complete.rentalRevenue, { version: 1, currency: 'GBP', complete: true, cashPence: 2000, creditPence: 0 });
  assert.deepEqual(complete.rentalCashTiming, { version: 1, currency: 'GBP',
    dated: [{ date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(complete.checkoutPaidAt)),
      receivedPence: 2000, refundedPence: 0, count: 1 }], undated: { receivedPence: 0, refundedPence: 0, count: 0 } });
  const effects = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectNoHandoverEffects'), booking);
  assert.deepEqual(effects, { paidAt: complete.checkoutPaidAt, pickedUpAt: null, returnedAt: null, cancellation: null, return: null,
    refunds: 0, emailKinds: [], handovers: 0 });
  const reconcile = makeFunctionReference('cross_stock_fixture:convert');
  assert.equal((await managerBackend.client.action(reconcile, { booking: projection })).receipts[0].outcome, 'stale');
  assert.equal((await managerBackend.client.action(reconcile, { booking: complete })).receipts[0].outcome, 'unchanged');
  if (noHandoverFinance) {
    const conflicting = { ...complete, rentalRevenue: { ...complete.rentalRevenue, cashPence: 2100 } };
    assert.equal((await managerBackend.client.action(reconcile, { booking: conflicting })).receipts[0].outcome, 'stale');
    const config = JSON.parse(fs.readFileSync(path.join(managerBackend.dir, '.convex/local/default/config.json'), 'utf8'));
    assert.equal(typeof config.adminKey, 'string', 'Fixture has a local deployment key');
    managerBackend.client.setAdminAuth(config.adminKey, { issuer: 'urn:rental-manager:deployment-service', subject: 'rental-manager-service' });
    const month = complete.rentalCashTiming.dated[0].date.slice(0, 7);
    const hydrated = (await managerState()).reservations.find(row => row._id === mirror._id);
    assert.equal(hydrated.net_to_owner_gbp, 20);
    assert.deepEqual(hydrated.site_rental_revenue, complete.rentalRevenue);
    assert.equal(hydrated.revenue_date, complete.rentalCashTiming.dated[0].date);
    assert.equal((await managerBackend.client.query(makeFunctionReference('finance:overview'), { month })).source, 2000);
    await managerBackend.client.mutation(makeFunctionReference('finance:freeze'), {
      month, danielBps: 5000, note: 'Synthetic no-handover revenue', expectedRevision: 0,
    });
    const overview = await managerBackend.client.query(makeFunctionReference('finance:overview'), { month });
    assert.equal(overview.current.revenue, 2000);
    assert.equal(overview.current.daniel, 1000);
    assert.equal(overview.current.leo, 1000);
    const lifetime = await managerBackend.client.query(makeFunctionReference('revenue:getLifetimeByMonth'), { accountSlug: 'dbcinema_web', _bypassMv: true });
    assert.equal(lifetime.months.find(row => row.month === month).dbcinemaWebOrganic, 20);
    console.log('PASS paired no-handover cash: Manager hydrated one receipt and Finance overview, snapshot and lifetime agree at £20.');
  }
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:dropNoHandoverLedgerEvidence'), booking);
  const legacy = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  assert.deepEqual(legacy.rentalRevenue, { version: 1, currency: 'GBP', complete: false });
  assert.equal(legacy.rentalCashTiming, undefined);
  console.log('PASS paired no-handover closure: lost Manager reply, exact replay, retained payment, website release and stale pending mirror rejection.');
}

async function runCatalogue(siteBackend, managerBackend) {
  const endpoint = new URL('/dbcinema/storefront-read', managerBackend.site).href;
  for (const [key, value] of [
    ['RMV2_WEBHOOK_URL', 'https://catalogue-fixture.convex.site/dbcinema/booking-sync'],
    ['RMV2_WEBHOOK_SECRET', 'synthetic-sync-secret'],
    ['SYNTHETIC_CATALOGUE_ENDPOINT', endpoint],
  ]) await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  if (catalogueTagOrdering) {
    const productId = await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedTagOrdering'), {});
    return runCatalogueTagOrdering(siteBackend, managerBackend, endpoint, productId);
  }

  const seed = await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedCatalogue'), {});
  const usesOwnerReview = fs.existsSync(path.join(managerBackend.dir,'convex','lib','storefront_substitution_review.ts')) &&
    !fs.existsSync(path.join(managerBackend.dir,'convex','lib','componentReplacementEvidence.ts'));
  if (usesOwnerReview && !catalogueLegacy) {
    const readReview = makeFunctionReference('hygglo_products:storefrontSubstitutionReview');
    const saveReview = makeFunctionReference('hygglo_products:saveStorefrontSubstitutionReview');
    await assert.rejects(managerBackend.client.query(readReview,{productId:seed[0].productId}),/OWNER_AUTH_REQUIRED/);
    const config = JSON.parse(fs.readFileSync(path.join(managerBackend.dir,'.convex','local','default','config.json'),'utf8'));
    const operator = new ConvexHttpClient(managerBackend.client.url);
    operator.setAdminAuth(config.adminKey,{issuer:'urn:rental-manager:deployment-service',subject:'rental-manager-service'});
    for (const {productId,sourceExcerpt,bodyId,replacementId} of seed.filter(item=>item.replacementId)) {
      const current = await operator.query(readReview,{productId});
      assert.equal(current.coverage.structured,true);
      assert.deepEqual(current.coverage.unresolved,[sourceExcerpt]);
      const saved = await operator.mutation(saveReview,{productId,expectedRevision:current.revision,expectedSnapshotFingerprint:current.snapshotFingerprint,
        rules:[{original:{sellerExcerpt:sourceExcerpt},replacementMasterItemId:replacementId,quantityPerKit:1,
          priceAdjustmentPence:500,extensionAdjustmentPence:Array.from({length:30},(_,index)=>(index+1)*125),
          replacementSizeScore:2,weights:[{masterItemId:bodyId,weightGrams:1000},{masterItemId:replacementId,weightGrams:900}]}]});
      assert.deepEqual(saved,{revision:1,active:true});
    }
  }
  const productIds = seed.map(row => row.productId);
  const replacementIds = seed.flatMap(row => row.replacementId ? [row.replacementId] : []);
  const inspect = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectCatalogue'), { productIds, replacementIds });
  const importCatalogue = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:importCatalogue'), {});
  const read = async () => {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'x-dbcinema-sync-token': 'synthetic-sync-secret' },
      body: JSON.stringify({ path: 'hygglo_products:catalogueForStorefront', args: { accountSlug: 'dbcinema' } }) });
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.doesNotMatch(text, /PRIVATE|review_note|inventory_fingerprint/);
    const receipt = JSON.parse(text);
    assert.equal(receipt.protocolVersion, 1);
    return seed.map(row => receipt.value.find(item => item.productId === row.productId));
  };
  if (catalogueLegacy) {
    assert.ok((await read()).every(row => row.copySourceFingerprint === undefined && row.componentReplacementEvidence === undefined));
    await assert.rejects(importCatalogue(), /lacks the verified marketing-only tag state/);
    assert.deepEqual(await inspect(), { listings: [null, null, null], pools: [null, null] });
    console.log('PASS older catalogue transport reproduces the failed import without creating listings or replacement pools.');
    return;
  }
  const upstream = await read();
  for (const [index, fixture] of seed.entries()) {
    const row = upstream[index];
    assert.match(row.copySourceFingerprint, /^v1:[a-f0-9]{64}$/);
    assert.equal(row.marketingOnlyMode, 'manual');
    assert.equal(row.marketingOnlyUpdatedAt, 456);
    if (fixture.replacementId) assert.equal(row.componentReplacementEvidence?.checkoutAvailable, false);
    const substitutions = row.componentReplacementEvidence?.reviewedSubstitutions ?? [];
    assert.equal(substitutions.length, fixture.replacementId ? 1 : 0);
    if (!fixture.replacementId) continue;
    const [rule] = substitutions;
    assert.deepEqual(rule.declaredMissingOriginal, {
      descriptorId: fixture.descriptor, label: fixture.original, quantityPerKit: 1,
      sourceUrl: fixture.sourceUrl, sourceExcerpt: fixture.sourceExcerpt,
    });
    assert.deepEqual(rule.replacementInventory, {
      masterItemId: fixture.replacementId, name: fixture.gm, active: true, quantityOwned: 2, replacementCost: 2500,
    });
    assert.equal(rule.priceAdjustmentPence, 500);
    assert.deepEqual(rule.extensionAdjustmentPence, Array.from({ length: 30 }, (_, index) => (index + 1) * 125));
  }
  assert.equal((await importCatalogue()).listings, 3);
  const stored = await inspect();
  for (const [index, row] of stored.listings.entries()) {
    assert.equal(row.hyggloProductId, productIds[index]);
    assert.deepEqual(row.componentReplacementEvidence, seed[index].replacementId ? upstream[index].componentReplacementEvidence : undefined);
  }
  for (const [index, pool] of stored.pools.entries()) {
    assert.equal(pool.rmv2ItemId, replacementIds[index]);
    assert.equal(pool.reviewedSubstituteOnly, true);
    assert.equal(pool.active, false);
    assert.equal(pool.quantityOwned, 0);
  }
  if (usesOwnerReview) {
    const date = Math.floor(Date.now()/86400000)*86400000+10*86400000;
    const stockItems = stored.listings.map(row => ({listingId:row._id,start:date,end:date,pickupTime:'10:00',returnTime:'17:00'}));
    const refresh = makeFunctionReference('sync:refreshCartStock');
    const suggestions = makeFunctionReference('componentReplacementPreview:basketPreview');
    for (const [index,item] of stockItems.entries()) {
      assert.deepEqual(await siteBackend.client.query(suggestions,{items:[{...item,key:'source'}],sourceKey:'source'}),
        {status:index<2?'refresh_required':'ready',options:[]});
    }
    await siteBackend.client.action(refresh,{items:stockItems});
    for (const [index,item] of stockItems.entries()) {
      const {status,options} = await siteBackend.client.query(suggestions,{items:[{...item,key:'source'}],sourceKey:'source'});
      assert.equal(status,'ready');
      assert.equal(options.length,index<2?1:0);
      if (options.length) {
        const [option] = options;
        assert.equal(option.original,seed[index].original);
        assert.equal(option.replacement,seed[index].gm);
        assert.equal(option.priceAdjustmentPence,500);
        assert.equal(option.quantity,1);
        assert.equal(option.equipmentPricePence,Math.round(stored.listings[index].pricing.daily*100)+500);
        const overCapacity = await siteBackend.client.query(suggestions,{items:[{...item,key:'source',qty:3}],sourceKey:'source'});
        assert.deepEqual(overCapacity,{status:'ready',options:[]});
      }
    }
    console.log('PASS paired customer basket previews: both reviewed GM options appear only after live Manager stock refresh, with their exact £5 price difference and real capacity limit.');
  }
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:changeCatalogueCopy'), { listingId: seed[0].listingId });
  const changed = await read();
  assert.notEqual(changed[0].copySourceFingerprint, upstream[0].copySourceFingerprint);
  assert.deepEqual(changed[0].componentReplacementEvidence?.reviewedSubstitutions ?? [], []);
  await importCatalogue();
  const after = await inspect();
  assert.equal(after.listings[0].componentReplacementEvidence, undefined);
  assert.deepEqual(after.listings[1].componentReplacementEvidence, upstream[1].componentReplacementEvidence);
  assert.equal(after.listings[2].componentReplacementEvidence, undefined);
  console.log('PASS paired catalogue: both reviewed lens rules import exactly; absent or changed evidence cannot make a replacement bookable.');
  if (usesOwnerReview) await runTwoCameraKit(siteBackend,managerBackend,seed[0].bodyId);
}

async function runTwoCameraKit(siteBackend,managerBackend,body) {
  const manager = name => makeFunctionReference(`cross_stock_fixture:${name}`);
  const kit = await managerBackend.client.mutation(manager('seedTwoCameraKit'),{body});
  await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:importCatalogue'),{});
  const {listings:[listing]} = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectCatalogue'),{productIds:[kit.productId],replacementIds:[]});
  assert.equal(listing.stockMappingStatus,'complete');
  assert.equal(listing.inventoryFacts.reviewRequired,false);
  assert.equal(listing.components.length,3);
  assert.ok(listing.components.every(component=>component.qty===2));
  const date = Math.floor(Date.now()/86400000)*86400000+10*86400000;
  const iso = new Date(date).toISOString().slice(0,10);
  const request = {listingId:listing._id,start:date,end:date,pickupTime:'10:00',returnTime:'17:00'};
  const monthStart = Date.parse(`${iso.slice(0,7)}-01T00:00:00Z`);
  // Force the production refresh path between consecutive synthetic edits. A
  // normal cart otherwise uses its pre-edit five-minute freshness window.
  const refresh = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:forceManagerStockRefresh'),{});
  const detail = () => siteBackend.client.query(makeFunctionReference('availability:forListing'),request);
  const cart = async () => (await siteBackend.client.query(makeFunctionReference('availability:forCart'),{items:[request]}))[listing._id];
  const calendar = async () => (await siteBackend.client.query(makeFunctionReference('availability:forCalendar'),{
    listingId:listing._id,monthStart,pickupTime:request.pickupTime,returnTime:request.returnTime,items:[],
  }))[iso];
  const findAvailable = async available => {
    await refresh();
    assert.equal((await detail()).available,available?1:0);
    assert.equal((await cart()).ok,available);
    assert.equal((await calendar()).ok,available);
  };
  await findAvailable(true);
  const placeOrder = (itemId,state,sequence=0) => managerBackend.client.mutation(manager('competingTripodOrder'),{itemId,date:iso,state,sequence});
  await placeOrder(kit.other,'confirmed');
  await findAvailable(true);
  await placeOrder(kit.tripod,'pending_review');
  await findAvailable(true);
  await placeOrder(kit.tripod,'confirmed');
  await findAvailable(false);
  await placeOrder(kit.tripod,'confirmed',1);
  const response = await fetch(new URL('/dbcinema/storefront-read',managerBackend.site),{
    method:'POST',headers:{'x-dbcinema-sync-token':'synthetic-sync-secret'},
    body:JSON.stringify({path:'items:sharedStockForStorefront',args:{}}),
  });
  assert.equal(response.status,200);
  const pool = (await response.json()).value[0].units.find(unit=>unit.masterItemId===kit.tripod);
  assert.equal(pool.windows[0].qty,2,'Distinct confirmed orders for the same renter and kit occupy two units');
  const probe = await fetch(managerBackend.site,{method:'POST',headers:{'x-shared-stock-token':secret},body:JSON.stringify({version:1,operation:'acquire',args:{
    requestId:'same-renter-overlapping-orders',items:[{itemId:kit.tripod,start:date+10*3600000,returnAt:date+17*3600000,quantity:1}],
  }})});
  assert.equal(probe.status,409,'Exact Manager acquire also refuses the exhausted shared pool');
  await placeOrder(kit.tripod,'cancelled',1);
  await placeOrder(kit.tripod,'cancelled');
  await findAvailable(true);
  console.log('PASS paired two-camera kit: exact FX3, lens and tripod counts; independent or pending orders preserve availability, one confirmed overlapping tripod blocks detail/calendar/cart until cancellation.');

  const summerDay = Date.UTC(2035,5,4), before = {listingId:listing._id,start:summerDay,end:summerDay,pickupTime:'19:00',returnTime:'23:00'};
  await managerBackend.client.mutation(manager('seedTripodBlackout'),{itemId:kit.tripod,date:'2035-06-05'});
  await refresh();
  const availability = makeFunctionReference('availability:forListing');
  assert.equal((await siteBackend.client.query(availability,{...before,returnTime:'22:00'})).available,1);
  assert.equal((await siteBackend.client.query(availability,{...before,end:summerDay+86400000,returnTime:'09:00'})).available,0);
  const blackoutRead = await fetch(new URL('/dbcinema/storefront-read',managerBackend.site),{
    method:'POST',headers:{'x-dbcinema-sync-token':'synthetic-sync-secret'},
    body:JSON.stringify({path:'items:sharedStockForStorefront',args:{}}),
  });
  assert.equal(blackoutRead.status,200);
  const blackout = (await blackoutRead.json()).value[0].units.find(unit=>unit.masterItemId===kit.tripod).windows[0];
  assert.deepEqual(blackout,{start:summerDay+23*3600000,end:summerDay+47*3600000,qty:2});
  const reserve = (requestId,returnAt) => fetch(managerBackend.site,{method:'POST',headers:{'x-shared-stock-token':secret},body:JSON.stringify({version:1,operation:'acquire',args:{
    requestId,items:[{itemId:kit.tripod,start:summerDay+18*3600000,returnAt,quantity:1}],
  }})});
  assert.equal((await reserve('summer_blackout_boundary_overlaps',summerDay+22*3600000+1)).status,409);
  assert.equal((await reserve('summer_blackout_boundary_exact',summerDay+22*3600000)).status,200);
  console.log('PASS paired owner blackout: website hours and Manager stock feed agree, with exact London-midnight admission and 1 ms overlap rejected.');

  const conflictDay = Date.UTC(2035,5,7);
  await managerBackend.client.mutation(manager('seedEarlierTripodConflict'),{itemId:kit.tripod,date:'2035-06-07'});
  await refresh();
  const afternoon = {listingId:listing._id,start:conflictDay,end:conflictDay,pickupTime:'12:00',returnTime:'17:00'};
  assert.equal((await siteBackend.client.query(availability,{...afternoon,pickupTime:'11:30'})).available,0);
  assert.equal((await siteBackend.client.query(availability,afternoon)).available,1);
  const bookWindow = (requestId,start) => fetch(managerBackend.site,{method:'POST',headers:{'x-shared-stock-token':secret},body:JSON.stringify({version:1,operation:'acquire',args:{
    requestId,items:[{itemId:kit.tripod,start,returnAt:conflictDay+16*3600000,quantity:1}],
  }})});
  assert.equal((await bookWindow('prior_conflict_overlaps',conflictDay+11*3600000-1)).status,409);
  assert.equal((await bookWindow('prior_conflict_ended',conflictDay+11*3600000)).status,200);
  console.log('PASS paired earlier stock conflict: over-capacity interval remains blocked, later pickup at the freed boundary is bookable on both apps.');

  const nextDate = '2035-06-10', nextDay = Date.UTC(2035,5,10);
  await managerBackend.client.mutation(manager('seedNextTripodHandover'),{itemId:kit.tripod,date:nextDate});
  await refresh();
  const gridRef = makeFunctionReference('calendar:searchCalendarInventory');
  const gridArgs = {query:'Small rig tripod',weekStartIso:'2035-06-04'};
  await run(managerBackend.cli, ['env', 'set', 'RENTAL_MANAGER_ACCESS', 'owner'], { cwd: managerBackend.dir, env: managerBackend.env });
  await assert.rejects(managerBackend.client.query(gridRef, gridArgs), /OWNER_AUTH_REQUIRED/);
  const localConfig = JSON.parse(fs.readFileSync(path.join(managerBackend.dir,'.convex','local','default','config.json'),'utf8'));
  const calendarOperator = new ConvexHttpClient(managerBackend.client.url);
  calendarOperator.setAdminAuth(localConfig.adminKey,{issuer:'urn:rental-manager:deployment-service',subject:'rental-manager-service'});
  const wholeGrid = await calendarOperator.query(gridRef,gridArgs);
  const websiteGrid = await calendarOperator.query(gridRef,{...gridArgs,accountSlug:'dbcinema_web'});
  assert.ok(wholeGrid.reservationIds.length > 0);
  assert.deepEqual(websiteGrid.reservationIds,[]);
  for (const grid of [wholeGrid, websiteGrid]) {
    const cell = grid.items.find(row => row.item_id === kit.tripod).availability.find(day => day.date === nextDate);
    assert.deepEqual(cell,{date:nextDate,free:0,total:2,booked:2,free_from:null,pending:0});
  }
  console.log('PASS paired owner calendar search: filtering to website calendar bars preserves cross-account physical stock, with owner authorization enforced.');
  const quoteTripod = returnTime => managerBackend.client.query(manager('quoteTripodStock'),{date:nextDate,returnTime});
  const quoteKit = returnTime => siteBackend.client.query(availability,{listingId:listing._id,start:nextDay,end:nextDay,pickupTime:'10:00',returnTime});
  assert.equal((await quoteTripod('16:01')).available,false);
  assert.equal((await quoteKit('16:01')).available,0);
  assert.equal((await quoteTripod('16:00')).available,true);
  assert.equal((await quoteKit('16:00')).available,1);
  const admitTurnaround = (requestId,returnAt) => fetch(managerBackend.site,{method:'POST',headers:{'x-shared-stock-token':secret},body:JSON.stringify({version:1,operation:'acquire',args:{
    requestId,items:[{itemId:kit.tripod,start:nextDay+9*3600000,returnAt,quantity:1}],
  }})});
  assert.equal((await admitTurnaround('next_handover_overlaps',nextDay+15*3600000+1)).status,409);
  assert.equal((await admitTurnaround('next_handover_exact',nextDay+15*3600000)).status,200);
  console.log('PASS paired requested turnaround: Manager chat quote, website listing and exact admission agree with the next pickup boundary.');

  const legacyDate = '2035-06-11', legacyDay = Date.UTC(2035,5,11);
  await managerBackend.client.mutation(manager('seedIndexedTripodOrder'),{itemId:kit.tripod,date:legacyDate});
  await refresh();
  assert.equal((await managerBackend.client.query(manager('quoteTripodStock'),{date:legacyDate,returnTime:'16:00'})).free_units,0);
  assert.equal((await siteBackend.client.query(availability,{listingId:listing._id,start:legacyDay,end:legacyDay,pickupTime:'10:00',returnTime:'16:00'})).available,0);
  const legacyProbe = await fetch(managerBackend.site,{method:'POST',headers:{'x-shared-stock-token':secret},body:JSON.stringify({version:1,operation:'acquire',args:{
    requestId:'legacy_indexed_tripod_quantity',items:[{itemId:kit.tripod,start:legacyDay+9*3600000,returnAt:legacyDay+15*3600000,quantity:1}],
  }})});
  assert.equal(legacyProbe.status,409);
  console.log('PASS paired legacy catalogue-index quantity: the two-tripod order consumes both units in the stock feed and signed admission.');

  const overlapDay = Date.UTC(2031,0,1);
  const oldBookingId = 'distinct-paired-hold-mirror';
  const overlap = {itemId:kit.tripod,start:overlapDay+10*3600000,returnAt:overlapDay+16*3600000,quantity:1};
  const claim = (requestId, bookingId) => fetch(managerBackend.site,{method:'POST',headers:{'x-shared-stock-token':secret},body:JSON.stringify({version:1,operation:'acquire',args:{
    requestId,...(bookingId ? {bookingId} : {}),items:[overlap],
  }})});
  assert.equal((await claim('independent_window_prepared',oldBookingId)).status,200);
  await managerBackend.client.mutation(manager('seedOriginal'),{itemId:kit.tripod,bookingId:oldBookingId,start:overlap.start,returnAt:overlap.returnAt,revision:1});
  assert.equal((await managerBackend.client.query(manager('quoteTripodStock'),{date:'2031-01-01',returnTime:'16:00'})).free_units,0);
  assert.equal((await claim('competing_third_tripod')).status,409);
  console.log('PASS paired distinct mirror and claim: identical window and booking reference cannot hide an independent hold from the quote or signed admission.');


}

async function runCatalogueTagOrdering(siteBackend, managerBackend, endpoint, productId) {
  const inspect = async () => (await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectCatalogue'), { productIds:[productId], replacementIds:[] })).listings[0];
  const importCatalogue = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:importCatalogue'), {});
  assert.equal((await importCatalogue()).listings, 1);
  const initialListing = await inspect();
  assert.equal(initialListing.marketingOnly,false);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:setTagOrderingPrice'), {productId});
  const delayedBody = await fetch(endpoint, { method: 'POST', headers: { 'x-dbcinema-sync-token': 'synthetic-sync-secret' },
    body: JSON.stringify({ path: 'hygglo_products:catalogueForStorefront', args: { accountSlug: 'dbcinema' } }) });
  assert.equal(delayedBody.status, 200);
  const priorCatalogue = await delayedBody.text();
  const deliveryBodies = [];
  const receiver = new URL('/dbcinema/manager-marketing-tags',siteBackend.site);
  const delayed = http.createServer(async (request, response) => {
    if (request.url === '/dbcinema/storefront-read') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(priorCatalogue);
      return;
    }
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString();
      deliveryBodies.push(body);
      const sent = await fetch(receiver,{method:'POST',headers:{ 'content-type':'application/json','x-dbcinema-sync-token':request.headers['x-dbcinema-sync-token'] },body});
      const receipt = await sent.text();
      response.writeHead(deliveryBodies.length === 1 ? 502 : sent.status,{'content-type':'application/json'});
      response.end(receipt);
    } catch { response.writeHead(500).end(); }
  });
  await new Promise(resolve => delayed.listen(0, '127.0.0.1', resolve));
  const delayedEndpoint = `http://127.0.0.1:${delayed.address().port}/dbcinema/storefront-read`;
  try {
    await run(managerBackend.cli, ['env', 'set', 'DBCINEMA_MARKETING_WRITE_SECRET', 'synthetic-marketing-write'], { cwd: managerBackend.dir, env: managerBackend.env });
    const requestId = '95d752fa-d170-4b46-9e2f-a0dad7f6178d';
    const edit = { productId, marketingOnly: true, expectedUpdatedAt: 456 };
    const managerWrite = () => fetch(new URL('/dbcinema/storefront-marketing-write', managerBackend.site), {
      method:'POST', headers:{ 'x-dbcinema-sync-token':'synthetic-marketing-write', 'content-type':'application/json' },
      body:JSON.stringify({ protocolVersion:1, requestId,changes:[edit] }),
    });
    const write = await managerWrite();
    assert.equal(write.status, 200);
    const receipt = await write.json();
    assert.equal(receipt.requestId, requestId);
    const [tag] = receipt.results;
    assert.equal(tag.marketingOnly, true);
    assert.ok(tag.updatedAt > edit.expectedUpdatedAt);
    assert.deepEqual(await (await managerWrite()).json(), receipt, 'Retry returns the same saved Manager receipt');
    const push = changes => fetch(new URL('/dbcinema/manager-marketing-tags', siteBackend.site), {
      method:'POST', headers:{ 'x-dbcinema-sync-token':'synthetic-sync-secret', 'content-type':'application/json' },
      body:JSON.stringify({ protocolVersion:1,changes }),
    });
    assert.deepEqual(await (await push([tag])).json(), {protocolVersion:1,acknowledged:1,missing:0,stale:0});
    const confirmedTag = await inspect();
    assert.equal(confirmedTag.marketingOnly,true);
    assert.equal(confirmedTag.marketingOnlyUpdatedAt,tag.updatedAt);
    await run(siteBackend.cli, ['env', 'set', 'SYNTHETIC_CATALOGUE_ENDPOINT', delayedEndpoint], { cwd: siteBackend.dir, env: siteBackend.env });
    assert.equal((await importCatalogue()).skipped,false,'The delayed response is different from the first import and is processed');
    assert.deepEqual(await inspect(),confirmedTag,'An older Manager catalogue response cannot overwrite the confirmed tag or its listing mapping');
    assert.deepEqual(await (await push([{...tag,marketingOnly:false}])).json(), {protocolVersion:1,acknowledged:0,missing:0,stale:1});
    await run(siteBackend.cli, ['env', 'set', 'SYNTHETIC_CATALOGUE_ENDPOINT', endpoint], { cwd: siteBackend.dir, env: siteBackend.env });
    await importCatalogue();
    const freshTag = await inspect();
    assert.equal(freshTag.marketingOnly,true);
    assert.equal(freshTag.marketingOnlyUpdatedAt,tag.updatedAt);
    assert.notEqual(freshTag.pricing.daily,initialListing.pricing.daily,'The fresh version applies the intended catalogue update');
    const freshCatalogue = await fetch(endpoint, { method: 'POST', headers: { 'x-dbcinema-sync-token': 'synthetic-sync-secret' },
      body: JSON.stringify({ path:'hygglo_products:catalogueForStorefront',args:{accountSlug:'dbcinema'} }) });
    assert.equal(freshCatalogue.status,200);
    assert.equal((await freshCatalogue.json()).value.find(row=>row.productId===productId)?.marketingOnlyUpdatedAt,tag.updatedAt);
    console.log('PASS paired catalogue ordering: authenticated Manager change and replay, delayed import rejected for that listing, fresh import accepted, conflicting equal revision cannot unhide the kit.');

    for (const [key,value] of [
      ['DBCINEMA_MARKETING_SYNC_URL','https://synthetic.convex.site/dbcinema/manager-marketing-tags'],
      ['SYNTHETIC_MARKETING_ENDPOINT',`http://127.0.0.1:${delayed.address().port}/dbcinema/manager-marketing-tags`],
    ]) await run(managerBackend.cli,['env','set',key,value],{cwd:managerBackend.dir,env:managerBackend.env});
    const manager = name => makeFunctionReference(`cross_stock_fixture:${name}`);
    const { deliveryId,saved } = await managerBackend.client.action(manager('saveTagForDelivery'),{productId,expectedUpdatedAt:tag.updatedAt});
    assert.equal(saved,1);
    assert.deepEqual(await managerBackend.client.action(manager('sendTagDelivery'),{deliveryId}),{synced:false});
    assert.equal((await inspect()).marketingOnly,false,'The site applied the write even though Manager lost its receipt');
    const pending = await managerBackend.client.query(manager('tagDelivery'),{deliveryId});
    assert.equal(pending.attempts,1);
    await managerBackend.client.mutation(manager('ageTagDelivery'),{deliveryId});
    await managerBackend.client.action(manager('recoverTagDelivery'),{});
    assert.equal(await managerBackend.client.query(manager('tagDelivery'),{deliveryId}),null);
    assert.equal(deliveryBodies.length,2);
    assert.equal(deliveryBodies[0],deliveryBodies[1]);
    assert.equal((await inspect()).marketingOnlyUpdatedAt,pending.changes[0].updatedAt);
    console.log('PASS paired Manager tag recovery: real website applied the first send, receipt loss retained the outbox, due recovery replayed exactly once.');
  } finally { await new Promise(resolve => delayed.close(resolve)); }
}

async function runZeroSwapTransport(managerBackend, seed, inspect, call, start, returnAt) {
  const itemId = await managerBackend.client.mutation(seed, {});
  const bookingId = 'synthetic-zero-swap-booking';
  const swapId = 'synthetic-zero-swap';
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedOriginal'), { itemId, bookingId, start, returnAt });
  const retained = [{ itemId, start, returnAt, quantity: 1 }];
  const acquire = { operation: 'acquireZero', args: { requestId: `swap_${swapId}`, bookingId, oldItems: retained, newItems: retained } };
  const incorrect = { ...acquire, args: { ...acquire.args, newItems: [{ ...retained[0], quantity: 2 }] } };
  assert.notEqual((await call(incorrect)).status, 'confirmed', 'A zero delta cannot add a physical unit');
  assert.equal((await call(acquire, true)).status, 'unknown');
  const prepared = await call(acquire);
  assert.equal(prepared.status, 'confirmed');
  assert.equal(prepared.result.replayed, true);
  const identity = { id: prepared.result.requestId, fingerprint: prepared.result.fingerprint, executionKey: `swap_execution_${swapId}` };
  assert.equal((await call({ operation: 'beginExecution', args: identity })).status, 'confirmed');
  assert.equal((await call({ operation: 'checkExecution', args: identity })).status, 'confirmed');
  const end = returnAt + 3600000;
  const windows = [{ reservationId: 'physical-1', inventoryUnitId: 'unit-1', managerItemId: itemId,
    start, end, quantity: 1, endExclusive: true, turnaroundBufferMinutes: 60 }];
  const receipt = { swapId, bookingId, managerRequestId: identity.id, fingerprint: identity.fingerprint,
    executionKey: identity.executionKey, bookingRevision: 4, appliedAt: start, windows };
  const booking = {
    id: bookingId, revision: 4, status: 'confirmed', start, end: returnAt, checkoutPaidAt: start, paidConfirmedAt: start,
    verification: { version: 1, provider: 'didit', status: 'verified', checks: { identity: 'approved', selfie: 'approved', address: 'approved' },
      accountId: 'synthetic-account', sessionId: 'synthetic-didit', updatedAt: start, securityReady: true, archiveReady: true,
      requiresDroneLicence: false, droneLicenceStatus: 'not_required', documentsApproved: true, approved: true },
    lineItems: [], physicalReservations: windows.map(({ managerItemId, quantity, ...window }) => ({
      ...window, rmv2ItemId: managerItemId, qty: quantity, stockWindowVersion: 2,
    })),
    stockApplicationReceipt: receipt,
  };
  const send = async payload => {
    const response = await fetch(managerBackend.site.replace('/shared-stock', '/booking-sync'), {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': 'synthetic-sync-secret' },
      body: JSON.stringify({ booking: payload }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const bad = await send({ ...booking, stockApplicationReceipt: { ...receipt, windows: [{ ...windows[0], inventoryUnitId: 'different-unit' }] } });
  assert.equal(bad.outcome, 'ignored');
  const applied = await send(booking);
  assert.equal(applied.outcome, 'applied', JSON.stringify({ outcome: applied.outcome, reason: applied.reason, appliedRevision: applied.appliedRevision }));
  assert.deepEqual(applied.stockAcknowledgement, { swapId, managerRequestId: identity.id, fingerprint: identity.fingerprint, executionKey: identity.executionKey, bookingRevision: 4 });
  assert.deepEqual((await send(booking)).stockAcknowledgement, applied.stockAcknowledgement);
  assert.equal((await call({ operation: 'checkConversion', args: { ...identity, receipt } })).result.stockRisk, false);
  assert.notEqual((await call({ operation: 'checkConversion', args: { ...identity, receipt: { ...receipt, appliedAt: start + 1 } } })).status, 'confirmed');
  const state = await managerBackend.client.query(inspect, {});
  assert.equal(state.claims.find(row => row.requestId === identity.id).state, 'converted');
  assert.equal(state.claims.find(row => row.requestId === identity.id).holdsStock, false);
  assert.equal(state.reservations.filter(row => row.hygglo_order_id === bookingId).length, 1);
  console.log('PASS paired zero-delta swap: authenticated receiver validates exact windows, replays one conversion, and never holds additional stock.');
}

async function runCompensationTransport(managerBackend, seed, inspect, call, start, returnAt) {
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
}

async function runStorefrontSwap(siteBackend, managerBackend, seed, inspect) {
  const oldManagerId = await managerBackend.client.mutation(seed, {}), newManagerId = await managerBackend.client.mutation(seed, {});
  const seedSwap = makeFunctionReference('cross_stock_fixture:seedSwap'), applySwap = makeFunctionReference('cross_stock_fixture:applySwap'), inspectSwap = makeFunctionReference('cross_stock_fixture:inspectSwap'), convert = makeFunctionReference('cross_stock_fixture:convert');
  const seedOriginal = makeFunctionReference('cross_stock_fixture:seedOriginal');
  const createSwap = async args => {
    const booking = await siteBackend.client.mutation(seedSwap, args);
    if (managerSwapOnly || websiteAdditionOnly) await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), { bookingId: booking.bookingId });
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
    const siteState = await siteBackend.client.query(inspectSwap, { bookingId: swap.bookingId, swapId });
    console.error("Synthetic zero-price swap diagnostic", JSON.stringify({ status: siteState.swap.status, operations: siteState.operations.map(({ operation, state }) => ({ operation, state })) }));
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
  const rejectedImport = await managerBackend.client.action(convert, { booking: wrongPhysical }).catch(() => null);
  assert.ok(rejectedImport === null || rejectedImport.receipts[0].outcome === 'ignored');
  const rejected = await managerBackend.client.query(inspect, {});
  assert.ok(rejected.claims.some(row => row.requestId === acquired.result.requestId));
  const rejectedBooking = rejected.reservations.find(row => row.hygglo_order_id === swap.bookingId);
  assert.equal(rejectedBooking.site_revision, 0);
  assert.equal(rejectedBooking.site_item_windows[0].item_id, oldManagerId);
  assert.equal(rejected.requests.find(row => row._id === acquired.result.requestId).state, 'execution_started');
  const convertedImport = await managerBackend.client.action(convert, { booking });
  const imported = convertedImport.receipts[0];
  assert.equal(imported.stockAcknowledgement?.swapId, swapId, JSON.stringify({
    outcome: imported.outcome, reason: imported.reason, appliedRevision: imported.appliedRevision,
    sentRevision: booking.revision, receiptRevision: booking.stockApplicationReceipt.bookingRevision,
    documentsApproved: booking.verification.documentsApproved, approved: booking.verification.approved,
    receiptWindows: booking.stockApplicationReceipt.windows.length, physicalWindows: booking.physicalReservations.length,
    receiptWindowFlags: booking.stockApplicationReceipt.windows.map(({ endExclusive, turnaroundBufferMinutes }) => [endExclusive, turnaroundBufferMinutes]),
    projectionWindowFlags: booking.physicalReservations.map(({ endExclusive, turnaroundBufferMinutes }) => [endExclusive, turnaroundBufferMinutes]),
  }));
  const reconciled = await managerBackend.client.query(inspect, {});
  assert.equal(reconciled.claims.find(row => row.requestId === acquired.result.requestId)?.holdsStock, false, 'Keep the converted claim as an audit receipt after its hold becomes the booking reservation.');
  assert.equal(reconciled.reservations.find(row => row.hygglo_order_id === swap.bookingId).site_item_windows[0].item_id, newManagerId);
  assert.equal(reconciled.requests.find(row => row._id === acquired.result.requestId).state, 'converted');
  assert.equal((await siteBackend.client.action(applySwap, { swapId })).already, true);
  console.log('PASS paired storefront swap: accepted substitution moves physical stock once after exact Rental Manager conversion.');
  return { oldManagerId, newManagerId, seedSwap, applySwap, inspectSwap, convert, seedOriginal, createSwap, preview, propose, accept, swap, swapDate, proposalArgs, quote, swapId, receipt, acquired, booking, settled };
}

async function startSwapProvider(siteBackend, testKey) {
  const sessions = new Map(), payments = new Map(), syntheticRefunds = new Map();
  const loseDeliveryCreateReply = new Set();
  syntheticProvider = http.createServer(async (req, res) => {
    try {
      let payload = ''; for await (const chunk of req) { payload += chunk; if (payload.length > 32000) throw Error('Synthetic request too large.'); }
      let value;
      if (req.method === 'POST' && req.url === '/session') {
        const input = JSON.parse(payload), existing = [...sessions.values()].find(session => session.idempotency === input.options.idempotencyKey);
        if (existing) value = existing;
        else { const id = `cs_test_synthetic_${sessions.size + 1}`; value = { id, idempotency: input.options.idempotencyKey, url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', payment_status: 'unpaid', mode: 'payment', currency: 'gbp', amount_total: input.body.line_items.reduce((total, line) => total + line.price_data.unit_amount * line.quantity, 0), payment_method_types:['card'], metadata: input.body.metadata, expires_at: input.body.expires_at, created: Math.floor(Date.now() / 1000) }; sessions.set(id, value); }
        if (!existing && loseDeliveryCreateReply.delete(input.body.metadata.rentalDeliveryQuoteId)) {
          res.destroy();
          return;
        }
      } else if (req.method === 'POST' && req.url === '/sessions') {
        const { created, limit } = JSON.parse(payload);
        const matching = [...sessions.values()].filter(session => session.created >= created.gte && session.created <= created.lte);
        value = { data: matching.slice(0, limit), has_more: matching.length > limit };
      } else if (req.method === 'POST' && req.url.startsWith('/expire/')) {
        value = sessions.get(req.url.slice('/expire/'.length));
        if (value?.status === 'open') value.status = 'expired';
      } else if (req.method === 'GET' && req.url.startsWith('/session/')) value = sessions.get(req.url.slice('/session/'.length));
      else if (req.method === 'GET' && req.url.startsWith('/payment/')) value = payments.get(req.url.slice('/payment/'.length));
      else if ((calendarOnly || pairedCheckoutOnly) && req.method === 'GET' && req.url === '/payment-method-configuration/pmc_synthetic') value = { id:'pmc_synthetic', active:true, card:{display_preference:{value:'on'}}, apple_pay:{display_preference:{value:'off'}}, google_pay:{display_preference:{value:'off'}}, link:{display_preference:{value:'off'}} };
      else if (calendarOnly && req.method === 'GET' && decodeURIComponent(req.url) === '/postcode/SW1A1AA') value = { result: { latitude: 51.503, longitude: -0.141, region: 'London' } };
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
  return { sessions, payments, syntheticRefunds, loseDeliveryCreateReply };
}

async function acceptPaidSwap(siteBackend, managerBackend, seed, { createSwap, preview, propose, accept, inspectSwap }, { sessions, payments }, testKey) {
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
  return { up, upNew, upOld, upId, upState, upReceipt, finalize };
}

async function qualifyActiveSplitBridge(managerBackend, seed, inspect, call) {
  for (const key of ["DBCINEMA_ACTIVE_SPLIT_AUTHORITY_EXPERIMENTAL", "DBCINEMA_ACTIVE_SPLIT_JOINED_ACQUIRE_EXPERIMENTAL", "DBCINEMA_ACTIVE_SPLIT_CONVERSION_EXPERIMENTAL"])
    await run(managerBackend.cli, ['env', 'set', key, 'true'], { cwd: managerBackend.dir, env: managerBackend.env });
  const original = await managerBackend.client.mutation(seed, {}), replacement = await managerBackend.client.mutation(seed, {});
  // Keep the entire fixture on one UTC calendar day, including runs around midnight.
  const exchangeAt = Math.floor(Date.now() / 86_400_000) * 86_400_000 - 12 * 3_600_000;
  const bookingId = "synthetic-active-joined-booking";
  const evidenceFixture = makeFunctionReference('cross_stock_fixture:seedActiveSplitEvidence');
  const prepared = await managerBackend.client.mutation(evidenceFixture, { bookingId, original, replacement, exchangeAt, withHandover: false });
  const { requestId, ...windows } = prepared;
  const base = { ...windows, bookingId, exchangeAt };
  const evidence = await call({ operation: 'findActiveSplitEvidence', args: base });
  assert.equal(evidence.status, 'confirmed');
  const request = { operation: 'acquireActiveSplit', args: { ...base, requestId, attestationIds: evidence.result.attestationIds } };
  const rejected = await call({ ...request, args: { ...request.args, attestationIds: [evidence.result.attestationIds[0], 'forged'] } });
  assert.notEqual(rejected.status, 'confirmed');
  assert.equal((await call(request, true)).status, 'unknown');
  const retained = await call(request);
  assert.equal(retained.status, 'confirmed');
  assert.equal(retained.result.state, 'prepared');
  assert.equal(retained.result.replayed, true);
  const review = { operation: 'readActiveSplitHandover', args: { requestId, fingerprint: retained.result.fingerprint } };
  assert.notEqual((await call(review)).status, 'confirmed');
  await managerBackend.client.mutation(evidenceFixture, { bookingId, original, replacement, exchangeAt, withHandover: true });
  assert.equal((await call(review, true)).status, 'unknown');
  const handed = await call(review);
  assert.equal(handed.status, 'confirmed');
  assert.equal(handed.result.stockRisk, false);
  assert.deepEqual(JSON.parse(handed.result.receipt).items, [{ itemId: replacement, quantity: 1 }]);
  assert.equal((await call(review)).result.receipt, handed.result.receipt);
  const afterHandover = await call(request);
  assert.equal(afterHandover.status, 'confirmed');
  assert.equal(afterHandover.result.state, 'execution_started');
  assert.equal(afterHandover.result.replayed, true);
  const { claims, reservations } = await managerBackend.client.query(inspect, {});
  assert.equal(claims.filter(row => row.requestId === requestId).length, 1);
  assert.equal(claims.find(row => row.requestId === requestId).holdsStock, true);
  assert.equal(reservations.find(row => row.hygglo_order_id === bookingId).site_item_windows[0].item_id, original);
  console.log('PASS paired active split: exact owner-seeded serials and aggregate stock bind once, missing handover fails closed, and lost acquisition and handover responses replay.');

  const conversion = { operation: 'convertActiveSplit', args: { requestId, fingerprint: retained.result.fingerprint, bookingRevision: 8 } };
  assert.notEqual((await call(conversion)).status, 'confirmed', 'Cannot convert before the authenticated applied revision');
  const booking = {
    id: bookingId, revision: 8, status: 'active', start: exchangeAt - 3_600_000, end: exchangeAt + 3_600_000,
    verification: { version: 1, provider: 'didit', status: 'verified', checks: { identity: 'approved', selfie: 'approved', address: 'approved' },
      accountId: 'synthetic-active-account', sessionId: 'synthetic-active-didit', updatedAt: exchangeAt, securityReady: true, archiveReady: true,
      requiresDroneLicence: false, droneLicenceStatus: 'not_required', documentsApproved: true, approved: true },
    lineItems: [], physicalReservations: windows.newItems.map((row, i) => ({
      reservationId: `physical-${i}`, inventoryUnitId: `unit-${i}`, rmv2ItemId: row.itemId, start: row.start,
      end: row.returnAt + 3_600_000, qty: row.quantity, stockWindowVersion: 2, endExclusive: true, turnaroundBufferMinutes: 60,
    })),
  };
  const publish = async value => {
    const response = await fetch(managerBackend.site.replace('/shared-stock', '/booking-sync'), {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': 'synthetic-sync-secret' },
      body: JSON.stringify({ booking: value }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await publish({ ...booking, revision: 9 })).reason, 'active_split_claim_pending');
  const wrong = { ...booking, physicalReservations: [{ ...booking.physicalReservations[0], qty: 2 }, booking.physicalReservations[1]] };
  assert.equal((await publish(wrong)).reason, 'active_split_projection_mismatch');
  assert.equal((await publish(booking)).reason, 'active_split_projection_staged');
  assert.equal((await publish(booking)).reason, 'active_split_projection_staged');
  assert.equal((await managerBackend.client.query(inspect, {})).reservations.find(row => row.hygglo_order_id === bookingId).site_revision, 7);
  assert.equal((await call(conversion, true)).status, 'unknown');
  const converted = await call(conversion);
  assert.equal(converted.status, 'confirmed');
  assert.equal(converted.result.replayed, true);
  assert.equal(converted.result.paymentVerified, false);
  assert.equal(JSON.parse(converted.result.receipt).handoverEvidence, handed.result.receipt);
  assert.equal((await publish(booking)).outcome, 'unchanged');
  const finalMirror = (await managerBackend.client.query(inspect, {})).reservations.find(row => row.hygglo_order_id === bookingId);
  assert.equal(finalMirror.site_revision, 8);
  assert.equal(finalMirror.site_item_windows.length, 2);
  assert.equal((await managerBackend.client.query(inspect, {})).claims.find(row => row.requestId === requestId).holdsStock, false);
  console.log('PASS paired active split conversion: reordered or mismatched projections preserve stock, exact projection stages, and a lost response returns the same committed receipt.');

}

async function startAmendmentSyncProxy(siteBackend, managerBackend, upId) {
  let dropReceipt = true;
  const droppedExtensionReceipts = new Set();
  let managerReply;
  syncProxy = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/dbcinema/booking-sync') { res.writeHead(404); res.end(); return; }
      let payload = '';
      for await (const chunk of req) { payload += chunk; if (payload.length > 100000) throw Error('Too large'); }
      const upstream = await fetch(managerBackend.site.replace('/shared-stock', '/booking-sync'), {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': req.headers['x-dbcinema-sync-token'] ?? '' },
        body: payload,
      });
      const reply = await upstream.text();
      managerReply = JSON.parse(reply);
      if (upId && dropReceipt && managerReply.stockAcknowledgement?.swapId === upId) { dropReceipt = false; res.destroy(); return; }
      const extensionId = (managerReply.extensionStockAcknowledgement ?? managerReply.additionStockAcknowledgement)?.requestId;
      if (extensionId && !droppedExtensionReceipts.has(extensionId)) {
        droppedExtensionReceipts.add(extensionId);
        res.destroy();
        return;
      }
      res.writeHead(upstream.status, { 'content-type': 'application/json' }); res.end(reply);
    } catch { res.writeHead(502); res.end(); }
  });
  await new Promise(resolve => syncProxy.listen(0, '127.0.0.1', resolve));
  for (const [key, value] of [['RMV2_WEBHOOK_URL', `http://127.0.0.1:${syncProxy.address().port}/dbcinema/booking-sync`],
    ['RMV2_WEBHOOK_SECRET', 'synthetic-sync-secret'], ['RMV2_OUTBOUND_ENABLED', 'true']])
    await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  return () => managerReply;
}

async function qualifyPaidSwapDelivery(siteBackend, managerBackend, seed, inspect, swapFlow) {
  const { createSwap, preview, propose, accept, inspectSwap, swapDate } = swapFlow;
  const { sessions, payments, syntheticRefunds } = await startSwapProvider(siteBackend);
  const { up, upOld, upNew, upId, upReceipt } = await acceptPaidSwap(siteBackend, managerBackend, seed, swapFlow, { sessions, payments });
  const readManagerReply = await startAmendmentSyncProxy(siteBackend, managerBackend, upId);
  const booking = { bookingId: up.bookingId };
  const websiteState = () => siteBackend.client.query(inspectSwap, { ...booking, swapId: upId });
  const managerState = async () => {
    const { claims, reservations } = await managerBackend.client.query(inspect, {});
    return { claim: claims.find(row => row.requestId === upReceipt.managerRequestId), mirror: reservations.find(row => row.hygglo_order_id === up.bookingId) };
  };
  const deliver = async () => {
    await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expedite'), booking);
    return siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  };
  const external = await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'), { itemId: upNew, date: swapDate });
  assert.equal((await deliver()).ok, false);
  assert.equal(readManagerReply().outcome, 'ignored');
  const blocked = await websiteState();
  assert.equal(blocked.receipt.deliveryState, 'pending');
  assert.equal(blocked.booking.activeItemSwapId, upId);
  assert.equal((await managerState()).claim.holdsStock, true);
  assert.equal((await managerState()).mirror.site_item_windows[0].item_id, upOld);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'), { reservationId: external });

  assert.equal((await deliver()).ok, false, 'A response lost after conversion cannot confirm the storefront swap');
  assert.equal((await managerState()).claim.state, 'converted');
  assert.equal((await websiteState()).receipt.deliveryState, 'pending');
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:advanceRevision'), booking);
  const replay = await deliver();
  assert.equal(replay.ok, true, JSON.stringify(replay));
  const settled = await websiteState();
  assert.equal(settled.receipt.deliveryState, 'acknowledged');
  assert.equal(settled.booking.activeItemSwapId, undefined);
  assert.equal(settled.messages.filter(message => message.text.startsWith('Your equipment change is confirmed:')).length, 1);
  assert.equal((await managerState()).mirror.site_item_windows[0].item_id, upNew);
  assert.equal(sessions.size, 1);
  assert.equal(payments.size, 1);
  console.log('PASS paired paid upgrade: one simulated £5 payment, late stock contention holds the original, a lost receipt gates the renter, and replay confirms once.');

  const oldItem = await managerBackend.client.mutation(seed, {}), newItem = await managerBackend.client.mutation(seed, {});
  const paymentIntentId = 'pi_synthetic_downgrade_original', token = 'synthetic-downgrade-token';
  const down = await createSwap({ oldManagerId: oldItem, newManagerId: newItem, newPrice: 6, paymentIntentId, renterToken: token });
  payments.set(paymentIntentId, { id: paymentIntentId, status: 'succeeded', currency: 'gbp', amount_received: 1000, metadata: { bookingId: down.bookingId } });
  const proposal = { token: 'synthetic-test-admin-only', bookingId: down.bookingId, lineIndex: 0, newListingId: down.newId };
  const quote = await siteBackend.client.query(preview, proposal);
  assert.equal(quote.quote.deltaPence, -400);
  const swapId = await siteBackend.client.mutation(propose, { ...proposal, requestId: 'synthetic-downgrade-request', quoteSnapshot: quote.quoteSnapshot, confirmed: true });
  const acceptDown = { token, id: swapId, expectedDeltaPence: -400, confirmed: true };
  const currentDown = () => siteBackend.client.query(inspectSwap, { bookingId: down.bookingId, swapId });
  assert.equal((await siteBackend.client.action(accept, acceptDown)).status, 'pending');
  assert.equal((await siteBackend.client.action(accept, acceptDown)).status, 'pending');
  assert.notEqual((await currentDown()).booking.lineItems[0].listingId, down.newId);
  const refunds = [...syntheticRefunds.values()].filter(refund => refund.payment_intent === paymentIntentId);
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].amount, 400);
  refunds[0].status = 'succeeded';
  assert.equal((await siteBackend.client.action(accept, acceptDown)).applied, true);
  assert.equal((await siteBackend.client.action(accept, acceptDown)).applied, true);
  assert.equal([...syntheticRefunds.values()].filter(refund => refund.payment_intent === paymentIntentId).length, 1);
  const downPending = await currentDown();
  assert.equal(downPending.booking.lineItems[0].listingId, down.newId);
  assert.equal(downPending.receipt.deliveryState, 'pending');
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expedite'), { bookingId: down.bookingId });
  const downDelivered = await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), { bookingId: down.bookingId });
  assert.equal(downDelivered.ok, true, JSON.stringify(downDelivered));
  const downConfirmed = await currentDown();
  assert.equal(downConfirmed.receipt.deliveryState, 'acknowledged');
  assert.equal(downConfirmed.booking.activeItemSwapId, undefined);
  const mirror = (await managerBackend.client.query(inspect, {})).reservations.find(row => row.hygglo_order_id === down.bookingId);
  assert.equal(mirror.site_item_windows[0].item_id, newItem);
  console.log('PASS paired downgrade: one simulated £4 refund, original gear retained while pending, and exact Manager acknowledgement releases the change.');
  await qualifyExtensionSettlement(siteBackend, managerBackend, seed, inspect, swapFlow, { sessions, payments, syntheticRefunds });
  await qualifyWebsiteAddition(siteBackend, managerBackend, seed, inspect, swapFlow, { sessions, payments });
}

async function qualifyWebsiteAddition(siteBackend, managerBackend, seed, inspect, { createSwap }, { sessions, payments }) {
  const [oldManagerId, newManagerId] = await Promise.all([managerBackend.client.mutation(seed, {}), managerBackend.client.mutation(seed, {})]);
  const rental = await createSwap({ oldManagerId, newManagerId, renterToken: 'synthetic-addition-renter' });
  const identity = { bookingId: rental.bookingId };
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedAdditionRentalPolicy'), identity);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), identity);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expedite'), identity);
  assert.equal((await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), identity)).ok, true);
  await run(managerBackend.cli, ['env', 'set', 'DBCINEMA_ADDITION_STOCK_RESERVE_EXPERIMENTAL', 'true'], { cwd: managerBackend.dir, env: managerBackend.env });
  await run(siteBackend.cli, ['env', 'set', 'DBCINEMA_ADDITION_STOCK_CUTOVER_EXPERIMENTAL', 'true'], { cwd: siteBackend.dir, env: siteBackend.env });
  const start = () => siteBackend.client.action(makeFunctionReference('rentalAdditions:start'), {
    token: 'synthetic-test-admin-only', ...identity, requestId: 'paired-website-addition-quote', listingId: rental.newId,
    qty: 1, reason: 'Extra fixture equipment requested',
  });
  const read = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectAddition'), identity);
  const sessionsBefore = sessions.size;
  const day = new Date(rental.start).toISOString().slice(0, 10);
  const conflict = await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'), { itemId: newManagerId, date: day });
  await assert.rejects(start(), /extra equipment is no longer available/);
  assert.equal(sessions.size, sessionsBefore);
  assert.equal((await read()).links, 0);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'), { reservationId: conflict });
  const offer = await start();
  const offered = await read();
  assert.ok(offer.url);
  assert.equal(offered.addition.sessionId, offered.addition.managerAdditionStock.sessionId);
  assert.equal(offered.links, 1);
  assert.equal(sessions.size, sessionsBefore + 1);
  const sessionId = offered.addition.sessionId;
  const session = sessions.get(sessionId);
  const paymentIntentId = 'pi_synthetic_paid_exact_addition';
  Object.assign(session, { status: 'complete', payment_status: 'paid', payment_intent: paymentIntentId });
  payments.set(paymentIntentId, { id: paymentIntentId, status: 'succeeded', currency: 'gbp', amount_received: session.amount_total,
    metadata: { ...session.metadata, bookingId: rental.bookingId } });
  const finalize = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:finalizeAddition'), { id: offer.id, sessionId });
  await assert.rejects(finalize());
  const waiting = await read();
  assert.ok(waiting.addition.managerAdditionStock.settlementJson);
  assert.equal(waiting.addition.supplementalInvoice, undefined);
  assert.equal(waiting.lineCount, 1);
  assert.equal(waiting.confirmations, 0);
  await finalize();
  await finalize();
  const applied = await read();
  assert.equal(applied.addition.status, 'applied');
  assert.equal(applied.addition.supplementalInvoice.cardPaidPence, session.amount_total);
  assert.equal(applied.lineCount, 2);
  assert.equal(applied.confirmations, 1);
  assert.equal((await managerBackend.client.query(inspect, {})).reservations
    .find(row => row.hygglo_order_id === rental.bookingId).site_item_windows.length, 2);
  const [creditOld, creditNew] = await Promise.all([managerBackend.client.mutation(seed, {}), managerBackend.client.mutation(seed, {})]);
  const token = 'synthetic-addition-credit-renter';
  const creditRental = await createSwap({ oldManagerId: creditOld, newManagerId: creditNew, renterToken: token });
  const creditIdentity = { bookingId: creditRental.bookingId };
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedAdditionRentalPolicy'), creditIdentity);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), creditIdentity);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expedite'), creditIdentity);
  assert.equal((await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), creditIdentity)).ok, true);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionWallet'), { ...creditIdentity, amount: 25 });
  await run(siteBackend.cli, ['env', 'set', 'ADDITION_QUOTE_ACCEPTANCE_ENABLED', 'true'], { cwd: siteBackend.dir, env: siteBackend.env });
  const creditQuote = await siteBackend.client.action(makeFunctionReference('rentalAdditions:start'), {
    token: 'synthetic-test-admin-only', ...creditIdentity, requestId: 'paired-website-credit-addition', listingId: creditRental.newId,
    qty: 1, reason: 'Extra fixture equipment paid with credit',
  });
  const creditCustomer = { token, ...creditIdentity };
  const currentQuote = () => siteBackend.client.query(makeFunctionReference('rentalAdditionState:customerState'), creditCustomer);
  const quote = await currentQuote();
  assert.equal(creditQuote.awaitingAcceptance, true);
  assert.equal(quote.quoteAcceptanceRequired, true);
  await siteBackend.client.mutation(makeFunctionReference('rentalAdditionState:acceptAdditionQuote'), {
    ...creditCustomer, additionId: creditQuote.id, expectedSnapshot: quote.quoteAcceptanceSnapshot, confirmed: true,
  });
  assert.equal((await currentQuote()).creditChoiceBeforePayment, true);
  const creditSessionsBefore = sessions.size;
  const spendCredit = () => siteBackend.client.action(makeFunctionReference('rentalAdditions:useAccountCredit'), {
    ...creditCustomer, additionId: creditQuote.id,
    expectedAmount: quote.amount, expectedRentalCharge: quote.rentalCharge, expectedSecurityCharge: quote.securityCharge,
  });
  const readCredit = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectAddition'), creditIdentity);
  await assert.rejects(spendCredit());
  const creditPending = await readCredit();
  assert.ok(creditPending.addition.managerAdditionStock?.settlementJson);
  assert.equal(creditPending.creditState, 'reserved');
  assert.equal(creditPending.creditBalance, 25);
  assert.equal(creditPending.lineCount, 1);
  assert.equal(creditPending.confirmations, 0);
  assert.equal(creditPending.addition.supplementalInvoice, undefined);
  assert.equal((await spendCredit()).applied, true);
  assert.equal((await spendCredit()).applied, true);
  const creditSettled = await readCredit();
  assert.equal(creditSettled.creditState, 'consumed');
  assert.equal(creditSettled.creditBalance, 25 - quote.rentalCharge);
  assert.equal(creditSettled.lineCount, 2);
  assert.equal(creditSettled.confirmations, 1);
  assert.equal(creditSettled.links, 0);
  assert.equal(creditSettled.addition.supplementalInvoice.accountCreditAppliedPence, Math.round(quote.rentalCharge * 100));
  assert.equal(creditSettled.addition.supplementalInvoice.cardPaidPence, 0);
  assert.equal(sessions.size, creditSessionsBefore);
  assert.equal((await managerBackend.client.query(inspect, {})).reservations
    .find(row => row.hygglo_order_id === creditRental.bookingId).site_item_windows.length, 2);
  const [mixedOld, mixedNew] = await Promise.all([managerBackend.client.mutation(seed, {}), managerBackend.client.mutation(seed, {})]);
  const mixedToken = 'synthetic-addition-mixed-renter';
  const mixedRental = await createSwap({ oldManagerId: mixedOld, newManagerId: mixedNew, renterToken: mixedToken });
  const mixedIdentity = { bookingId: mixedRental.bookingId };
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedAdditionRentalPolicy'), mixedIdentity);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), mixedIdentity);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expedite'), mixedIdentity);
  assert.equal((await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), mixedIdentity)).ok, true);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionWallet'), { ...mixedIdentity, amount: 4 });
  const mixedOffer = await siteBackend.client.action(makeFunctionReference('rentalAdditions:start'), {
    token: 'synthetic-test-admin-only', ...mixedIdentity, requestId: 'paired-website-mixed-addition', listingId: mixedRental.newId,
    qty: 1, reason: 'Extra fixture equipment paid with credit and card',
  });
  const mixedCustomer = { token: mixedToken, ...mixedIdentity };
  const mixedQuote = await siteBackend.client.query(makeFunctionReference('rentalAdditionState:customerState'), mixedCustomer);
  await siteBackend.client.mutation(makeFunctionReference('rentalAdditionState:acceptAdditionQuote'), {
    ...mixedCustomer, additionId: mixedOffer.id, expectedSnapshot: mixedQuote.quoteAcceptanceSnapshot, confirmed: true,
  });
  const selectMixed = () => siteBackend.client.action(makeFunctionReference('rentalAdditions:useAccountCredit'), {
    ...mixedCustomer, additionId: mixedOffer.id, expectedAmount: mixedQuote.amount,
    expectedRentalCharge: mixedQuote.rentalCharge, expectedSecurityCharge: mixedQuote.securityCharge,
  });
  const inspectMixed = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectAddition'), mixedIdentity);
  const mixedSessionsBefore = sessions.size;
  assert.ok((await selectMixed()).url);
  assert.ok((await selectMixed()).url);
  const mixedReady = await inspectMixed();
  const mixedSession = sessions.get(mixedReady.addition.sessionId);
  assert.equal(mixedReady.addition.managerAdditionStock.sessionId, mixedSession.id);
  assert.equal(mixedSession.amount_total, 600);
  assert.equal(mixedReady.creditState, 'reserved');
  assert.equal(mixedReady.creditBalance, 4);
  assert.equal(sessions.size, mixedSessionsBefore + 1);
  const mixedPaymentId = 'pi_synthetic_mixed_addition';
  Object.assign(mixedSession, { status: 'complete', payment_status: 'paid', payment_intent: mixedPaymentId });
  payments.set(mixedPaymentId, { id: mixedPaymentId, status: 'succeeded', currency: 'gbp', amount_received: 600,
    metadata: { ...mixedSession.metadata, bookingId: mixedRental.bookingId } });
  const finalizeMixed = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:finalizeAddition'), {
    id: mixedOffer.id, sessionId: mixedSession.id,
  });
  await assert.rejects(finalizeMixed());
  const mixedWaiting = await inspectMixed();
  assert.equal(mixedWaiting.lineCount, 1);
  assert.equal(mixedWaiting.creditBalance, 4);
  assert.equal(mixedWaiting.confirmations, 0);
  assert.equal(mixedWaiting.addition.supplementalInvoice, undefined);
  await finalizeMixed();
  await finalizeMixed();
  const mixedDone = await inspectMixed();
  assert.equal(mixedDone.lineCount, 2);
  assert.equal(mixedDone.creditBalance, 0);
  assert.equal(mixedDone.creditState, 'consumed');
  assert.equal(mixedDone.confirmations, 1);
  assert.equal(mixedDone.links, 1);
  assert.equal(mixedDone.addition.supplementalInvoice.cardPaidPence, 600);
  assert.equal(mixedDone.addition.supplementalInvoice.accountCreditAppliedPence, 400);
  console.log('PASS paired storefront addition with mixed funding: one £6 card session, one £4 credit debit, one confirmed change.');

  const [switchOld, switchNew] = await Promise.all([managerBackend.client.mutation(seed, {}), managerBackend.client.mutation(seed, {})]);
  const switchToken = 'synthetic-addition-switch-renter';
  const switchRental = await createSwap({ oldManagerId: switchOld, newManagerId: switchNew, renterToken: switchToken });
  const switchIdentity = { bookingId: switchRental.bookingId };
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedAdditionRentalPolicy'), switchIdentity);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), switchIdentity);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expedite'), switchIdentity);
  assert.equal((await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), switchIdentity)).ok, true);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionWallet'), { ...switchIdentity, amount: 25 });
  const switchOffer = await siteBackend.client.action(makeFunctionReference('rentalAdditions:start'), {
    token: 'synthetic-test-admin-only', ...switchIdentity, requestId: 'paired-website-switched-addition',
    listingId: switchRental.newId, qty: 1, reason: 'Extra fixture equipment with a changed funding choice',
  });
  const switchCustomer = { token: switchToken, ...switchIdentity };
  const switchQuote = await siteBackend.client.query(makeFunctionReference('rentalAdditionState:customerState'), switchCustomer);
  await siteBackend.client.mutation(makeFunctionReference('rentalAdditionState:acceptAdditionQuote'), {
    ...switchCustomer, additionId: switchOffer.id, expectedSnapshot: switchQuote.quoteAcceptanceSnapshot, confirmed: true,
  });
  assert.ok((await siteBackend.client.action(makeFunctionReference('rentalAdditions:continueAcceptedQuote'), {
    ...switchCustomer, additionId: switchOffer.id, expectedSnapshot: switchQuote.quoteAcceptanceSnapshot,
  })).url);
  const readSwitch = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectAddition'), switchIdentity);
  const initialSwitch = await readSwitch();
  const sessionBeforeSwitch = sessions.get(initialSwitch.addition.sessionId);
  const requestBeforeSwitch = JSON.parse(initialSwitch.addition.managerAdditionStock.requestJson).args.requestId;
  const syntheticProcessingIntent = 'pi_synthetic_processing_switch';
  sessionBeforeSwitch.payment_intent = syntheticProcessingIntent;
  payments.set(syntheticProcessingIntent, { id: syntheticProcessingIntent, amount: 1000, amount_received: 0, currency: 'gbp', status: 'processing' });
  const switchFunding = () => siteBackend.client.action(makeFunctionReference('rentalAdditions:useAccountCredit'), {
    ...switchCustomer, additionId: switchOffer.id, expectedAmount: switchQuote.amount, expectedRentalCharge: switchQuote.rentalCharge,
    expectedSecurityCharge: switchQuote.securityCharge, expectedSessionId: sessionBeforeSwitch.id,
  });
  const switchSessionsBefore = sessions.size;
  await assert.rejects(switchFunding(), /Stripe is still checking/);
  const pendingSwitch = await readSwitch();
  assert.equal(pendingSwitch.addition.sessionId, sessionBeforeSwitch.id);
  assert.equal(pendingSwitch.creditState, null);
  assert.equal(pendingSwitch.lineCount, 1);
  assert.equal((await managerBackend.client.query(inspect, {})).claims.find(row => row.requestId === requestBeforeSwitch).holdsStock, true);
  const staleExpiry = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:reconcileExpiredAddition'), {
    id: switchOffer.id, sessionId: sessionBeforeSwitch.id,
  });
  assert.equal((await staleExpiry()).bookingId, switchRental.bookingId);
  assert.equal((await readSwitch()).addition.sessionId, sessionBeforeSwitch.id);
  payments.get(syntheticProcessingIntent).status = 'canceled';
  await assert.rejects(switchFunding());
  const switchSettling = await readSwitch();
  assert.equal(switchSettling.addition.previousPaymentSessionId, sessionBeforeSwitch.id);
  assert.equal(switchSettling.creditState, 'reserved');
  assert.equal(switchSettling.creditBalance, 25);
  assert.equal(switchSettling.lineCount, 1);
  const managerSwitch = await managerBackend.client.query(inspect, {});
  assert.equal(managerSwitch.claims.find(row => row.requestId === requestBeforeSwitch).holdsStock, false);
  assert.equal(managerSwitch.claims.find(row => row.requestId === `${requestBeforeSwitch}_credit`).state, 'converted');
  assert.equal((await staleExpiry()).bookingId, switchRental.bookingId);
  assert.equal((await switchFunding()).applied, true);
  assert.equal((await switchFunding()).applied, true);
  const switchDone = await readSwitch();
  assert.equal(switchDone.creditBalance, 15);
  assert.equal(switchDone.confirmations, 1);
  assert.equal(switchDone.links, 1);
  assert.equal(sessions.size, switchSessionsBefore);
  console.log('PASS paired addition funding switch: expired original card remained bound during a processing intent, then exact canceled evidence moved the hold to credit once.');
  const [complimentaryOld, complimentaryNew] = await Promise.all([managerBackend.client.mutation(seed, {}), managerBackend.client.mutation(seed, {})]);
  const complimentaryToken = 'synthetic-addition-complimentary-renter';
  const complimentaryRental = await createSwap({ oldManagerId: complimentaryOld, newManagerId: complimentaryNew, renterToken: complimentaryToken });
  const complimentaryIdentity = { bookingId: complimentaryRental.bookingId };
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedAdditionRentalPolicy'), complimentaryIdentity);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), complimentaryIdentity);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expedite'), complimentaryIdentity);
  assert.equal((await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), complimentaryIdentity)).ok, true);
  const complimentarySessionsBefore = sessions.size;
  const addComplimentary = () => siteBackend.client.action(makeFunctionReference('rentalAdditions:start'), {
    token: 'synthetic-test-admin-only', ...complimentaryIdentity, requestId: 'paired-website-complimentary-addition',
    listingId: complimentaryRental.newId, complimentary: true, qty: 1, reason: 'Complimentary fixture equipment',
  });
  const inspectComplimentary = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectAddition'), complimentaryIdentity);
  const giftOffer = await addComplimentary();
  assert.equal(giftOffer.awaitingAcceptance, true);
  const giftCustomer = { token: complimentaryToken, ...complimentaryIdentity };
  const giftQuote = await siteBackend.client.query(makeFunctionReference('rentalAdditionState:customerState'), giftCustomer);
  await siteBackend.client.mutation(makeFunctionReference('rentalAdditionState:acceptAdditionQuote'), {
    ...giftCustomer, additionId: giftOffer.id, expectedSnapshot: giftQuote.quoteAcceptanceSnapshot, confirmed: true,
  });
  const continueGift = () => siteBackend.client.action(makeFunctionReference('rentalAdditions:continueAcceptedQuote'), {
    ...giftCustomer, additionId: giftOffer.id, expectedSnapshot: giftQuote.quoteAcceptanceSnapshot,
  });
  await assert.rejects(continueGift());
  const complimentaryPending = await inspectComplimentary();
  assert.deepEqual(JSON.parse(complimentaryPending.addition.managerAdditionStock.settlementJson).booking.additionStockSettlement.evidence,
    { kind: 'no_card', creditUsedPence: 0, currency: 'GBP' });
  assert.equal(complimentaryPending.lineCount, 1);
  assert.equal(complimentaryPending.confirmations, 0);
  assert.equal((await continueGift()).status, 'held');
  assert.equal((await addComplimentary()).applied, true);
  const complimentaryDone = await inspectComplimentary();
  assert.equal(complimentaryDone.lineCount, 2);
  assert.equal(complimentaryDone.confirmations, 1);
  assert.equal(complimentaryDone.links, 0);
  assert.equal(complimentaryDone.creditState, null);
  assert.equal(complimentaryDone.addition.supplementalInvoice, undefined);
  assert.equal(sessions.size, complimentarySessionsBefore);
  assert.equal((await managerBackend.client.query(inspect, {})).reservations
    .find(row => row.hygglo_order_id === complimentaryRental.bookingId).site_item_windows.length, 2);
  await run(siteBackend.cli, ['env', 'set', 'ADDITION_QUOTE_ACCEPTANCE_ENABLED', 'false'], { cwd: siteBackend.dir, env: siteBackend.env });
  await run(siteBackend.cli, ['env', 'set', 'DBCINEMA_ADDITION_STOCK_CUTOVER_EXPERIMENTAL', 'false'], { cwd: siteBackend.dir, env: siteBackend.env });
  await run(managerBackend.cli, ['env', 'set', 'DBCINEMA_ADDITION_STOCK_RESERVE_EXPERIMENTAL', 'false'], { cwd: managerBackend.dir, env: managerBackend.env });
  console.log('PASS paired storefront additions: Manager admission before card checkout and exact acknowledgement before applying card, credit or complimentary updates.');
}

async function qualifySelectedMixedExtension(siteBackend, managerBackend, seed, inspect, call, provider) {
  const { sessions, payments } = provider;
  const website = siteBackend.client;
  const manager = managerBackend.client;
  await run(managerBackend.cli, ['env', 'set', 'DBCINEMA_EXTENSION_STOCK_RESERVE_EXPERIMENTAL', 'true'], { cwd: managerBackend.dir, env: managerBackend.env });
  await run(siteBackend.cli, ['env', 'set', 'DBCINEMA_EXTENSION_STOCK_CUTOVER_EXPERIMENTAL', 'true'], { cwd: siteBackend.dir, env: siteBackend.env });
  const [cameraId, lensId] = await Promise.all([
    manager.mutation(seed, { name: 'Camera selected for extension' }),
    manager.mutation(seed, { name: 'Lens due back at original time' }),
  ]);
  const token = 'synthetic-selected-mixed-extension-renter';
  const rental = await website.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: cameraId, newManagerId: lensId, renterToken: token, bookBoth: true, newPrice: 15,
  });
  const booking = { bookingId: rental.bookingId };
  const deliver = () => website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking);
  const project = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const mirror = async () => (await manager.query(inspect, {})).reservations.find(row => row.hygglo_order_id === rental.bookingId);
  const tailStart = rental.returnAt + 2 * 3600000, tailEnd = rental.returnAt + 5 * 3600000;
  const probeTail = (phase, itemId) => call({ operation: 'acquire', args: {
    requestId: 'mixed-extension-tail-' + phase,
    items: [{ itemId, start: tailStart, returnAt: tailEnd, quantity: 1 }],
  } });
  await website.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), booking);
  await website.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), booking);
  assert.equal((await deliver()).ok, true);
  const original = await project();
  const originalManager = await mirror();
  await website.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionWallet'), { ...booking, amount: 4 });
  const selection = { ...booking, token, extraDays: 1, lineItemIndexes: [0], requestedReturnTime: '20:00' };
  const quote = await website.query(makeFunctionReference('rentalExtensions:quote'), selection);
  assert.equal(quote.available, true, quote.reason);
  const amountPence = Math.round(quote.priceDelta * 100);
  assert.ok(amountPence > 400);
  const { requestId } = await website.mutation(makeFunctionReference('rentalExtensions:request'), {
    ...selection, requestKey: 'synthetic-mixed-selected-extension', expectedAmount: quote.priceDelta, expectedBase: quote.baseLines, useAccountCredit: true,
  });
  assert.equal((await deliver()).ok, true);
  const readExtension = () => website.query(makeFunctionReference('cross_stock_fixture:inspectExtension'), { requestId });
  const before = await readExtension();
  await website.action(makeFunctionReference('rentalExtensionPayments:approve'), {
    token: 'synthetic-test-admin-only', requestId, reason: 'Extra shoot time for the camera', expectedDecisionSnapshot: before.decisionSnapshot,
  });
  const offered = await readExtension();
  assert.equal(offered.creditState, 'reserved');
  assert.equal(offered.holds, 1);
  const sessionId = offered.request.stripePaymentLinkId;
  const session = sessions.get(sessionId);
  assert.equal(session.amount_total, amountPence - 400);
  assert.equal((await probeTail('camera-held', cameraId)).status, 'capacity_conflict');
  const nextLensBooking = await probeTail('lens-available', lensId);
  assert.equal(nextLensBooking.status, 'confirmed');
  assert.deepEqual((await mirror()).site_item_windows, originalManager.site_item_windows);
  const finalize = () => website.action(makeFunctionReference('cross_stock_fixture:finalizeExtension'), { sessionId });
  assert.equal((await finalize()).paid, false);
  assert.equal((await readExtension()).confirmations, 0);

  const paymentId = 'pi_synthetic_mixed_selected_extension';
  payments.set(paymentId, { id: paymentId, status: 'succeeded', currency: 'gbp', amount_received: amountPence - 400, metadata: session.metadata });
  Object.assign(session, { status: 'complete', payment_status: 'paid', payment_intent: paymentId });
  assert.equal((await finalize()).paid, true);
  const applied = await readExtension();
  assert.equal(applied.request.status, 'applied');
  assert.equal(applied.creditState, 'consumed');
  assert.equal(applied.creditBalance, 0);
  assert.equal(applied.confirmations, 1);
  assert.equal(applied.request.supplementalInvoice.cardPaidPence, amountPence - 400);
  assert.equal(applied.request.supplementalInvoice.accountCreditAppliedPence, 400);
  const updated = await project();
  assert.equal(updated.lineItems[0].end, original.lineItems[0].end + 86400000);
  assert.equal(updated.lineItems[0].returnTime, '20:00');
  assert.deepEqual(updated.lineItems[1], original.lineItems[1]);
  const updatedManager = await mirror();
  const cameraWindows = updatedManager.site_item_windows.filter(window => window.item_id === cameraId);
  assert.equal(Math.max(...cameraWindows.map(window => window.end)), rental.returnAt + 86400000 + 3 * 3600000);
  assert.deepEqual(updatedManager.site_item_windows.filter(window => window.item_id === lensId),
    originalManager.site_item_windows.filter(window => window.item_id === lensId));
  assert.equal((await probeTail('camera-committed', cameraId)).status, 'capacity_conflict');
  await finalize();
  assert.equal((await readExtension()).confirmations, 1);
  assert.equal((await readExtension()).creditBalance, 0);
  assert.equal((await project()).revision, updated.revision);
  console.log('PASS paired selected mixed-funded extension: camera alone gets a new return time, unrelated lens remains bookable after its original return, and card plus credit settle once.');
}

async function qualifyOverdueExtension(siteBackend, managerBackend, seed, inspect, call, provider) {
  const { sessions, payments } = provider;
  const website = siteBackend.client, manager = managerBackend.client;
  await run(siteBackend.cli, ['env', 'set', 'RENTAL_LATE_EXTENSION_ENABLED', 'true'], { cwd: siteBackend.dir, env: siteBackend.env });
  const [cameraId, lensId] = await Promise.all([
    manager.mutation(seed, { name: 'Overdue camera selected for extension' }),
    manager.mutation(seed, { name: 'Lens unchanged by camera late offer' }),
  ]);
  const token = 'synthetic-overdue-extension-renter';
  const rental = await website.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), {
    oldManagerId: cameraId, newManagerId: lensId, renterToken: token, bookBoth: true, newPrice: 15, overdue: true,
  });
  const booking = { bookingId: rental.bookingId };
  const project = () => website.query(makeFunctionReference('cross_stock_fixture:getSyncBooking'), booking);
  const mirror = async () => (await manager.query(inspect, {})).reservations.find(row => row.hygglo_order_id === rental.bookingId);
  await website.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), { ...booking, collectedAt: rental.start });
  await website.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), booking);
  assert.equal((await website.action(makeFunctionReference('cross_stock_fixture:deliver'), booking)).ok, true);
  const original = await project(), originalManager = await mirror();
  const day = 86400000;
  const targetEnd = rental.item.end + 4 * day;
  const selection = {
    ...booking, token: 'synthetic-test-admin-only', lineItemIndexes: [0], lateDays: 2, targetEnd, requestedReturnTime: '18:00',
    customFee: { description: 'Additional equipment handling', amountPence: 250 },
  };
  const quote = await website.query(makeFunctionReference('rentalExtensions:adminLateQuote'), selection);
  assert.equal(quote.available, true, quote.reason);
  assert.equal(quote.offerSendAvailable, true);
  assert.equal(quote.latePence, 2000, 'Only the chosen camera is charged for its two late days');
  assert.equal(quote.extensionPence, 2000);
  assert.equal(quote.totalPence, 4250);
  const { requestId } = await website.action(makeFunctionReference('rentalExtensionPayments:sendLateOffer'), {
    ...selection, requestKey: 'synthetic-overdue-selected-extension', expectedFingerprint: quote.quoteFingerprint,
  });
  const state = () => website.query(makeFunctionReference('cross_stock_fixture:inspectExtension'), { requestId });
  const accept = {
    token, requestId, expectedFingerprint: createHash('sha256').update(quote.quoteFingerprint).digest('hex'),
  };
  const accepts = makeFunctionReference('rentalExtensionPayments:acceptLateAndPay');
  assert.equal((await state()).request.status, 'pending');
  assert.equal((await state()).request.stripePaymentLinkId, undefined);
  const paymentLink = await website.action(accepts, accept);
  assert.equal((await website.action(accepts, accept)).url, paymentLink.url);
  const { stripePaymentLinkId: sessionId, managerExtensionStock } = (await state()).request;
  assert.ok(managerExtensionStock?.fingerprint, 'Rental Manager must reserve the extra window before accepting card payment');
  const checkout = sessions.get(sessionId);
  assert.equal(checkout.amount_total, 4250);

  const tailStart = rental.returnAt + 3 * day, tailEnd = tailStart + 2 * 3600000;
  const probe = (itemId, suffix) => call({ operation: 'acquire', args: {
    requestId: 'overdue-extension-' + suffix, items: [{ itemId, start: tailStart, returnAt: tailEnd, quantity: 1 }],
  } });
  assert.equal((await probe(cameraId, 'camera-held')).status, 'capacity_conflict');
  assert.equal((await probe(lensId, 'lens-available')).status, 'confirmed');
  const finalize = () => website.action(makeFunctionReference('cross_stock_fixture:finalizeExtension'), { sessionId });
  assert.equal((await finalize()).paid, false);
  assert.deepEqual((await mirror()).site_item_windows, originalManager.site_item_windows);
  assert.deepEqual((await project()).lineItems, original.lineItems);

  const paymentId = 'pi_synthetic_overdue_selected_extension';
  payments.set(paymentId, { id: paymentId, status: 'succeeded', currency: 'gbp', amount_received: 4250, metadata: checkout.metadata });
  Object.assign(checkout, { status: 'complete', payment_status: 'paid', payment_intent: paymentId });
  assert.equal((await finalize()).paid, true);
  const applied = await state();
  assert.equal(applied.request.status, 'applied');
  assert.equal(applied.confirmations, 1);
  assert.equal(applied.total, original.total + 42.5);
  const invoice = applied.request.supplementalInvoice;
  assert.equal(invoice.cardPaidPence, 4250);
  const [late, extra, custom] = ['Late rental ·', 'Extension ·', 'Additional equipment handling'].map(label =>
    invoice.lines.find(line => line.title.includes(label)));
  assert.equal(late.end, extra.start, 'The same period cannot be charged as both overdue and extra hire');
  assert.deepEqual([late.amountPence, extra.amountPence, custom.amountPence], [2000, 2000, 250]);
  const updated = await project(), updatedManager = await mirror();
  assert.equal(updated.lineItems[0].end, targetEnd);
  assert.deepEqual(updated.lineItems[1], original.lineItems[1]);
  const extendedCamera = updated.physicalReservations.filter(window => window.rmv2ItemId === cameraId);
  assert.ok(extendedCamera.length > 0);
  assert.equal(Math.max(...updatedManager.site_item_windows.filter(window => window.item_id === cameraId).map(window => window.end)),
    Math.max(...extendedCamera.map(window => window.end)));
  assert.deepEqual(updatedManager.site_item_windows.filter(window => window.item_id === lensId),
    originalManager.site_item_windows.filter(window => window.item_id === lensId));
  assert.equal((await probe(cameraId, 'camera-committed')).status, 'capacity_conflict');
  await finalize();
  assert.equal((await state()).confirmations, 1);
  assert.equal((await project()).revision, updated.revision);
  console.log('PASS paired manual overdue offer: two item-level late days, future extension and custom fee settle once without overlapping charges or moving the unselected lens.');
}

async function qualifyExtensionSettlement(siteBackend, managerBackend, seed, inspect, { createSwap }, provider) {
  const { sessions, payments } = provider;
  const oldManagerId = await managerBackend.client.mutation(seed, {});
  const newManagerId = await managerBackend.client.mutation(seed, {});
  const token = 'synthetic-extension-renter';
  const rental = await createSwap({ oldManagerId, newManagerId, renterToken: token });
  const deliverMirror = async (bookingId = rental.bookingId) => {
    const identity = { bookingId };
    await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expedite'), identity);
    return siteBackend.client.action(makeFunctionReference('cross_stock_fixture:deliver'), identity);
  };
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), { bookingId: rental.bookingId });
  const initialDelivery = await deliverMirror();
  assert.equal(initialDelivery.ok, true, JSON.stringify(initialDelivery));
  await run(managerBackend.cli, ['env', 'set', 'DBCINEMA_EXTENSION_STOCK_RESERVE_EXPERIMENTAL', 'true'], { cwd: managerBackend.dir, env: managerBackend.env });
  await run(siteBackend.cli, ['env', 'set', 'DBCINEMA_EXTENSION_STOCK_CUTOVER_EXPERIMENTAL', 'true'], { cwd: siteBackend.dir, env: siteBackend.env });
  const selection = { token, bookingId: rental.bookingId, extraDays: 1, lineItemIndexes: [0], requestedReturnTime: '18:00' };
  const quote = await siteBackend.client.query(makeFunctionReference('rentalExtensions:quote'), selection);
  assert.equal(quote.available, true, quote.reason);
  assert.equal(quote.priceDelta, 10);
  const request = await siteBackend.client.mutation(makeFunctionReference('rentalExtensions:request'), {
    ...selection, requestKey: 'synthetic-extension-request', expectedAmount: quote.priceDelta, expectedBase: quote.baseLines,
  });
  const inspectExtension = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectExtension'), { requestId: request.requestId });
  const before = await inspectExtension();
  const approve = makeFunctionReference('rentalExtensionPayments:approve');
  const decision = { token: 'synthetic-test-admin-only', requestId: request.requestId, reason: 'Extra day for synthetic shoot', expectedDecisionSnapshot: before.decisionSnapshot };
  await assert.rejects(siteBackend.client.action(approve, { ...decision, token }), /unauthorized/i);
  await siteBackend.client.action(approve, decision);
  const offered = await inspectExtension();
  assert.equal(offered.request.managerExtensionStock.sessionId, offered.request.stripePaymentLinkId);
  const sessionId = offered.request.stripePaymentLinkId;
  const session = sessions.get(sessionId);
  assert.equal(session.amount_total, 1000);
  const managerMirror = async () => (await managerBackend.client.query(inspect, {})).reservations
    .find(row => row.hygglo_order_id === rental.bookingId);
  assert.equal((await managerMirror()).site_item_windows[0].end, rental.returnAt + 3600000);
  const finalize = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:finalizeExtension'), { sessionId });
  assert.equal((await finalize()).paid, false);
  assert.equal((await inspectExtension()).end, before.end);

  session.status = 'complete';
  session.payment_status = 'paid';
  session.payment_intent = 'pi_synthetic_extension_first';
  const payment = { id: session.payment_intent, status: 'succeeded', currency: 'gbp', amount_received: 999, metadata: session.metadata };
  payments.set(session.payment_intent, payment);
  await assert.rejects(finalize(), /Extension payment has not been confirmed by Stripe/);
  assert.equal((await inspectExtension()).end, before.end);
  assert.equal((await inspectExtension()).confirmations, 0);
  assert.equal((await managerMirror()).site_item_windows[0].end, rental.returnAt + 3600000);
  payment.amount_received = 1000;
  await assert.rejects(finalize());
  const awaitingAcknowledgement = await inspectExtension();
  assert.equal(awaitingAcknowledgement.end, before.end);
  assert.equal(awaitingAcknowledgement.confirmations, 0);
  assert.equal(awaitingAcknowledgement.request.supplementalInvoice, undefined);
  assert.ok(awaitingAcknowledgement.request.managerExtensionStock.settlementJson);
  const paid = await finalize();
  assert.equal(paid.paid, true);
  assert.equal(paid.closed, false);
  await finalize();
  const applied = await inspectExtension();
  assert.equal(applied.request.status, 'applied');
  assert.equal(applied.request.supplementalInvoice.cardPaidPence, 1000);
  assert.equal(applied.end, before.end + 86400000);
  assert.equal(applied.total, before.total + 10);
  assert.equal(applied.confirmations, 1);
  assert.ok(applied.request.managerExtensionStock.acknowledgedAt);
  const imported = await managerMirror();
  assert.ok(imported);
  assert.equal(imported.site_item_windows[0].item_id, oldManagerId);
  assert.equal(imported.site_item_windows[0].end, rental.returnAt + 86400000 + 3600000);
  const expiryItem = await managerBackend.client.mutation(seed, {});
  const expiryRental = await createSwap({ oldManagerId: expiryItem, newManagerId, renterToken: 'synthetic-extension-expiry-renter' });
  const expiryIdentity = { bookingId: expiryRental.bookingId };
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), expiryIdentity);
  assert.equal((await deliverMirror(expiryRental.bookingId)).ok, true);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionWallet'), { ...expiryIdentity, amount: 4 });
  const expirySelection = { ...selection, ...expiryIdentity, token: 'synthetic-extension-expiry-renter' };
  const expiryQuote = await siteBackend.client.query(makeFunctionReference('rentalExtensions:quote'), expirySelection);
  assert.equal(expiryQuote.available, true, expiryQuote.reason);
  const expiredRequest = await siteBackend.client.mutation(makeFunctionReference('rentalExtensions:request'), {
    ...expirySelection, requestKey: 'synthetic-extension-expiry-request', expectedAmount: expiryQuote.priceDelta, expectedBase: expiryQuote.baseLines, useAccountCredit: true,
  });
  assert.equal((await deliverMirror(expiryRental.bookingId)).ok, true);
  const requestId = expiredRequest.requestId;
  const inspectExpiry = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectExtension'), { requestId });
  const expiryBefore = await inspectExpiry();
  await siteBackend.client.action(approve, { ...decision, requestId, expectedDecisionSnapshot: expiryBefore.decisionSnapshot });
  const expiryOffer = await inspectExpiry();
  const expiredSessionId = expiryOffer.request.stripePaymentLinkId;
  const expirySession = sessions.get(expiredSessionId);
  assert.equal(expiryOffer.holds, 1);
  assert.equal(expiryOffer.creditState, 'reserved');
  assert.equal(expirySession.amount_total, 600);
  const claimId = JSON.parse(expiryOffer.request.managerExtensionStock.requestJson).args.requestId;
  const expiryManager = async () => {
    const state = await managerBackend.client.query(inspect, {});
    return {
      claim: state.claims.find(row => row.requestId === claimId),
      calendar: state.reservations.find(row => row.hygglo_order_id === expiryRental.bookingId),
    };
  };
  assert.equal((await expiryManager()).claim.holdsStock, true);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expireExtensionFixtureApproval'), { requestId });
  expirySession.status = 'expired';
  expirySession.payment_status = 'unpaid';
  expirySession.payment_intent = 'pi_synthetic_expired_extension';
  const unresolvedIntent = { id: expirySession.payment_intent, status: 'processing', currency: 'gbp', amount: expirySession.amount_total,
    amount_received: 0, metadata: expirySession.metadata };
  payments.set(unresolvedIntent.id, unresolvedIntent);
  const reconcileExpiry = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:reconcileExtensionFixture'), {});
  await reconcileExpiry();
  assert.equal((await inspectExpiry()).request.status, 'awaiting_payment');
  assert.equal((await inspectExpiry()).holds, 1);
  assert.equal((await inspectExpiry()).creditState, 'reserved');
  assert.equal((await expiryManager()).claim.holdsStock, true);
  unresolvedIntent.status = 'canceled';
  await reconcileExpiry();
  assert.equal((await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:finalizeExtension'), { sessionId: expiredSessionId })).expired, true);
  const expired = await inspectExpiry();
  assert.equal(expired.request.status, 'expired');
  assert.equal(expired.request.supplementalInvoice, undefined);
  assert.equal(expired.end, expiryBefore.end);
  assert.equal(expired.holds, 0);
  assert.equal(expired.confirmations, 0);
  assert.equal(expired.expiryMessages, 1);
  assert.equal(expired.creditState, 'released');
  assert.equal(expired.creditBalance, 4);
  const released = await expiryManager();
  assert.equal(released.claim.holdsStock, false);
  assert.equal(released.calendar.site_item_windows[0].end, expiryRental.returnAt + 3600000);
  console.log('PASS paired extension expiry: a processing intent preserves both holds and a canceled intent releases only the extension once.');
  const creditItem = await managerBackend.client.mutation(seed, {});
  const creditToken = 'synthetic-extension-credit-renter';
  const creditRental = await createSwap({ oldManagerId: creditItem, newManagerId, renterToken: creditToken });
  const creditIdentity = { bookingId: creditRental.bookingId };
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), creditIdentity);
  assert.equal((await deliverMirror(creditRental.bookingId)).ok, true);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionWallet'), { ...creditIdentity, amount: 15 });
  const creditSelection = { ...selection, ...creditIdentity, token: creditToken };
  const creditQuote = await siteBackend.client.query(makeFunctionReference('rentalExtensions:quote'), creditSelection);
  assert.equal(creditQuote.available, true, creditQuote.reason);
  const creditRequest = await siteBackend.client.mutation(makeFunctionReference('rentalExtensions:request'), {
    ...creditSelection, requestKey: 'synthetic-extension-credit-request', expectedAmount: creditQuote.priceDelta, expectedBase: creditQuote.baseLines, useAccountCredit: true,
  });
  assert.equal((await deliverMirror(creditRental.bookingId)).ok, true);
  const inspectCredit = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectExtension'), { requestId: creditRequest.requestId });
  const approveCredit = async () => siteBackend.client.action(approve, {
    ...decision, requestId: creditRequest.requestId, expectedDecisionSnapshot: (await inspectCredit()).decisionSnapshot,
  });
  const creditBefore = await inspectCredit();
  const sessionsBeforeCredit = sessions.size;
  await assert.rejects(approveCredit());
  const creditAwaitingAcknowledgement = await inspectCredit();
  assert.ok(creditAwaitingAcknowledgement.request.managerExtensionStock.settlementJson);
  assert.equal(creditAwaitingAcknowledgement.end, creditBefore.end);
  assert.equal(creditAwaitingAcknowledgement.holds, 1);
  assert.equal(creditAwaitingAcknowledgement.creditState, 'reserved');
  assert.equal(creditAwaitingAcknowledgement.creditBalance, 15);
  assert.equal(creditAwaitingAcknowledgement.confirmations, 0);
  assert.equal(creditAwaitingAcknowledgement.request.supplementalInvoice, undefined);
  await approveCredit();
  await approveCredit();
  const creditApplied = await inspectCredit();
  assert.equal(creditApplied.request.status, 'applied');
  assert.equal(creditApplied.request.settlementKind, 'account_credit');
  assert.equal(creditApplied.request.supplementalInvoice.cardPaidPence, 0);
  assert.equal(creditApplied.request.supplementalInvoice.accountCreditAppliedPence, 1000);
  assert.equal(creditApplied.end, creditBefore.end + 86400000);
  assert.equal(creditApplied.creditState, 'consumed');
  assert.equal(creditApplied.creditBalance, 5);
  assert.equal(creditApplied.holds, 0);
  assert.equal(creditApplied.confirmations, 1);
  assert.equal(sessions.size, sessionsBeforeCredit);
  const creditMirror = (await managerBackend.client.query(inspect, {})).reservations
    .find(row => row.hygglo_order_id === creditRental.bookingId);
  assert.equal(creditMirror.site_item_windows[0].end, creditRental.returnAt + 86400000 + 3600000);
  console.log('PASS paired credit-only extension: retries consume credit once, without Stripe or early confirmation.');
  await qualifyRefundedExtension(siteBackend, managerBackend, seed, inspect, createSwap, deliverMirror, selection, decision, newManagerId, provider);
  await run(siteBackend.cli, ['env', 'set', 'DBCINEMA_EXTENSION_STOCK_CUTOVER_EXPERIMENTAL', 'false'], { cwd: siteBackend.dir, env: siteBackend.env });
  await run(managerBackend.cli, ['env', 'set', 'DBCINEMA_EXTENSION_STOCK_RESERVE_EXPERIMENTAL', 'false'], { cwd: managerBackend.dir, env: managerBackend.env });
  console.log('PASS paired extension cutover: real approval and payment handlers require Manager stock acknowledgement before confirmation and invoice.');
}

async function qualifyRefundedExtension(siteBackend, managerBackend, seed, inspect, createSwap, deliverMirror, selection, decision, newManagerId, { sessions, payments, syntheticRefunds }) {
  const oldManagerId = await managerBackend.client.mutation(seed, {});
  const token = 'synthetic-extension-refunded-renter';
  const rental = await createSwap({ oldManagerId, newManagerId, renterToken: token });
  const identity = { bookingId: rental.bookingId };
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:queueExtensionFixtureMirror'), identity);
  assert.equal((await deliverMirror(rental.bookingId)).ok, true);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionWallet'), { ...identity, amount: 4 });
  const refundSelection = { ...selection, ...identity, token };
  const quote = await siteBackend.client.query(makeFunctionReference('rentalExtensions:quote'), refundSelection);
  assert.equal(quote.available, true, quote.reason);
  const { requestId } = await siteBackend.client.mutation(makeFunctionReference('rentalExtensions:request'), {
    ...refundSelection, requestKey: 'synthetic-extension-refunded-request', expectedAmount: quote.priceDelta, expectedBase: quote.baseLines, useAccountCredit: true,
  });
  assert.equal((await deliverMirror(rental.bookingId)).ok, true);
  const inspectExtension = () => siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectExtension'), { requestId });
  const before = await inspectExtension();
  await siteBackend.client.action(makeFunctionReference('rentalExtensionPayments:approve'), {
    ...decision, requestId, expectedDecisionSnapshot: before.decisionSnapshot,
  });
  const offered = await inspectExtension();
  const { stripePaymentLinkId: sessionId, managerExtensionStock } = offered.request;
  const claimId = JSON.parse(managerExtensionStock.requestJson).args.requestId;
  const inspectManager = async () => {
    const state = await managerBackend.client.query(inspect, {});
    return {
      claim: state.claims.find(row => row.requestId === claimId),
      rental: state.reservations.find(row => row.hygglo_order_id === rental.bookingId),
    };
  };
  const session = sessions.get(sessionId);
  assert.equal(session.amount_total, 600);
  await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:expireExtensionFixtureApproval'), { requestId });
  const paymentIntentId = 'pi_synthetic_extension_after_expiry';
  Object.assign(session, { status: 'complete', payment_status: 'paid', payment_intent: paymentIntentId });
  payments.set(paymentIntentId, { id: paymentIntentId, status: 'succeeded', currency: 'gbp', amount_received: 600, metadata: session.metadata });
  const finalize = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:finalizeExtension'), { sessionId });
  const reconcile = () => siteBackend.client.action(makeFunctionReference('cross_stock_fixture:reconcileExtensionFixture'), { status: 'refund_pending' });
  assert.equal((await finalize()).closed, true);
  assert.equal((await finalize()).closed, true);
  const refunds = [...syntheticRefunds.values()].filter(refund => refund.payment_intent === paymentIntentId);
  assert.equal(refunds.length, 1);
  const [refund] = refunds;
  assert.equal(refund.amount, 600);
  assert.equal(refund.status, 'pending');
  await reconcile();
  const pending = await inspectExtension();
  assert.equal(pending.request.status, 'refund_pending');
  assert.equal(pending.holds, 1);
  assert.equal(pending.creditState, 'reserved');
  assert.equal(pending.refundMessages, 0);
  assert.equal((await inspectManager()).claim.holdsStock, true);
  refund.status = 'succeeded';
  refund.amount = 599;
  await reconcile();
  assert.equal((await inspectExtension()).request.status, 'refund_pending');
  assert.equal((await inspectManager()).claim.holdsStock, true);
  refund.amount = 600;
  await reconcile();
  await reconcile();
  assert.equal((await finalize()).closed, true);
  const closed = await inspectExtension();
  assert.equal(closed.request.status, 'refunded');
  assert.equal(closed.request.refundEvidence.amountPence, 600);
  assert.equal(closed.request.supplementalInvoice, undefined);
  assert.equal(closed.end, before.end);
  assert.equal(closed.total, before.total);
  assert.equal(closed.creditState, 'released');
  assert.equal(closed.creditBalance, 4);
  assert.equal(closed.holds, 0);
  assert.equal(closed.refundMessages, 1);
  assert.equal(closed.confirmations, 0);
  const manager = await inspectManager();
  assert.equal(manager.claim.holdsStock, false);
  assert.equal(manager.rental.site_item_windows[0].end, rental.returnAt + 3600000);
  assert.equal([...syntheticRefunds.values()].filter(row => row.payment_intent === paymentIntentId).length, 1);
  console.log('PASS paired paid-after-expiry extension: exact refund confirmation releases the extension and credit once while preserving original dates.');
}

async function qualifyExtensionReserve(managerBackend, seed, inspect, call) {
  const flag = 'DBCINEMA_EXTENSION_STOCK_RESERVE_EXPERIMENTAL';
  const itemId = await managerBackend.client.mutation(seed, {});
  const bookingId = 'synthetic-extension-reserve-booking';
  const hour = 3600000, day = 24 * hour;
  const start = Date.UTC(2031, 0, 1, 10), returnAt = start + 8 * hour;
  const original = { itemId, start, returnAt, quantity: 1 };
  const seedOriginal = makeFunctionReference('cross_stock_fixture:seedExtensionOriginal');
  await managerBackend.client.mutation(seedOriginal, { itemId, bookingId, start, returnAt });
  const args = { bookingId, sourceRevision: 3, fundingSnapshot: 'a'.repeat(64), cardDuePence: 1000, creditAppliedPence: 0, requestId: 'extension_synthetic_paired_reserve',
    oldItems: [original], newItems: [{ ...original, returnAt: returnAt + day }] };
  const command = async (operation, input, token = secret) => {
    const response = await fetch(managerBackend.site, { method: 'POST', headers: { 'content-type': 'application/json', 'x-shared-stock-token': token },
      body: JSON.stringify({ version: 1, operation, args: input }) });
    return { status: response.status, body: await response.json() };
  };
  const reserve = (input, token) => command('reserveExtension', input, token);
  assert.equal((await reserve(args, 'invalid')).status, 401);
  assert.equal((await reserve(args)).status, 503);
  await run(managerBackend.cli, ['env', 'set', flag, 'true'], { cwd: managerBackend.dir, env: managerBackend.env });
  const [first, second] = await Promise.all([reserve(args), reserve(args)]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(first.body.result.fingerprint, second.body.result.fingerprint);
  assert.notEqual(first.body.result.replayed, second.body.result.replayed);
  const reserveCommand = { operation: 'reserveExtension', args };
  assert.equal((await call(reserveCommand, true)).status, 'unknown');
  const replay = await call(reserveCommand);
  assert.equal(replay.status, 'confirmed');
  assert.equal(replay.result.fingerprint, first.body.result.fingerprint);
  assert.equal(replay.result.replayed, true);
  assert.equal((await reserve({ ...args, fundingSnapshot: 'b'.repeat(64) })).status, 409);
  assert.equal((await reserve({ ...args, requestId: 'extension_synthetic_paired_other' })).status, 409);
  const competing = await call({ operation: 'acquire', args: { requestId: 'synthetic-extension-competitor',
    items: [{ itemId, start: returnAt + 2 * hour, returnAt: returnAt + day, quantity: 1 }] } });
  assert.equal(competing.status, 'capacity_conflict');
  const claimIdentity = { id: args.requestId, fingerprint: first.body.result.fingerprint };
  assert.notEqual((await call({ operation: 'releasePrepared', args: { ...claimIdentity, reason: 'abandoned_before_execution' } })).status, 'confirmed');
  const booking = {
    id: bookingId, revision: 4, status: 'confirmed', start, end: returnAt + day,
    verification: { version: 1, provider: 'didit', status: 'verified', checks: { identity: 'approved', selfie: 'approved', address: 'approved' },
      accountId: 'extension-fixture-account', sessionId: 'extension-fixture-didit', updatedAt: Date.now(), securityReady: true,
      archiveReady: true, requiresDroneLicence: false, droneLicenceStatus: 'not_required', documentsApproved: true, approved: true },
    lineItems: [], physicalReservations: [{
      reservationId: 'extension-stock', inventoryUnitId: 'extension-unit', rmv2ItemId: itemId,
      start, end: returnAt + day + hour, qty: 1, stockWindowVersion: 2, endExclusive: true, turnaroundBufferMinutes: 60,
    }],
  };
  const publish = async projection => {
    const delivery = await fetch(managerBackend.site.replace('/shared-stock', '/booking-sync'), {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': 'synthetic-sync-secret' },
      body: JSON.stringify({ booking: projection }),
    });
    assert.equal(delivery.status, 200);
    return delivery.json();
  };
  assert.equal((await publish(booking)).reason, 'extension_stock_claim_pending');
  const state = await managerBackend.client.query(inspect, {});
  assert.equal(state.claims.filter(row => row.requestId === args.requestId && row.holdsStock).length, 1);
  assert.equal(state.reservations.find(row => row.hygglo_order_id === bookingId).site_item_windows[0].end, returnAt + hour);
  const payment = { requestId: args.requestId, fingerprint: first.body.result.fingerprint, sessionId: 'cs_test_reserved_extension' };
  const evidence = { kind: 'stripe', sessionId: payment.sessionId, paymentIntentId: 'pi_reserved_extension',
    cardPaidPence: 1000, creditUsedPence: 0, currency: 'GBP' };
  const settlement = { requestId: args.requestId, fingerprint: first.body.result.fingerprint, fundingSnapshot: args.fundingSnapshot, evidence };
  const projection = { ...booking, extensionStockSettlement: settlement };
  assert.equal((await publish(projection)).reason, 'extension_stock_mismatch');
  assert.equal((await command('bindExtensionPayment', payment)).status, 200);
  assert.equal((await command('bindExtensionPayment', payment)).body.result.replayed, true);
  assert.equal((await publish({ ...projection, revision: 5 })).reason, 'extension_stock_mismatch');
  assert.equal((await publish({ ...projection, extensionStockSettlement: { ...settlement, evidence: { ...evidence, cardPaidPence: 999 } } })).reason, 'extension_stock_mismatch');
  const external = await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'), { itemId, date: '2031-01-02' });
  assert.equal((await publish(projection)).reason, 'extension_stock_capacity_conflict');
  assert.equal((await managerBackend.client.query(inspect, {})).reservations.find(row => row.hygglo_order_id === bookingId).site_revision, 3);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'), { reservationId: external });
  const applied = await publish(projection);
  assert.equal(applied.outcome, 'applied', JSON.stringify(applied));
  assert.equal(applied.extensionStockAcknowledgement.paymentVerified, false);
  const committedReplay = await publish(projection);
  assert.equal(committedReplay.outcome, 'unchanged');
  assert.deepEqual(committedReplay.extensionStockAcknowledgement, applied.extensionStockAcknowledgement);
  const committed = await managerBackend.client.query(inspect, {});
  assert.equal(committed.claims.find(row => row.requestId === args.requestId).holdsStock, false);
  assert.equal(committed.reservations.find(row => row.hygglo_order_id === bookingId).site_item_windows[0].end, returnAt + day + hour);
  assert.equal((await command('releaseExtension', { requestId: args.requestId, fingerprint: payment.fingerprint,
    evidence: { kind: 'expired_unpaid', sessionId: payment.sessionId, sessionStatus: 'expired', paymentStatus: 'unpaid' } })).status, 409);
  const releaseBooking = { bookingId, bookingRevision: 5, eventId: 'extension-terminal-release-0001', reason: 'booking_cancelled' };
  assert.equal((await command('releaseBooking', { ...releaseBooking, bookingRevision: 3 })).status, 409);
  assert.equal((await command('releaseBooking', { ...releaseBooking, bookingRevision: 4 })).status, 409);
  assert.equal((await command('releaseBooking', releaseBooking)).status, 409);
  assert.equal((await publish({ ...booking, revision: 5, status: 'cancelled', physicalReservations: [] })).outcome, 'applied');
  assert.equal((await command('releaseBooking', { ...releaseBooking, reason: 'booking_returned' })).status, 409);
  assert.equal((await command('releaseBooking', releaseBooking)).body.idempotent, false);
  assert.equal((await command('releaseBooking', releaseBooking)).body.idempotent, true);
  const availableAgain = await call({ operation: 'acquire', args: { requestId: 'synthetic-extension-after-cancel',
    items: [{ itemId, start: returnAt + 2 * hour, returnAt: returnAt + day, quantity: 1 }] } });
  assert.equal(availableAgain.status, 'confirmed');

  const refundItem = await managerBackend.client.mutation(seed, {});
  const refundBooking = 'synthetic-extension-refunded-booking';
  await managerBackend.client.mutation(seedOriginal, { itemId: refundItem, bookingId: refundBooking, start, returnAt });
  const refundArgs = { ...args, bookingId: refundBooking, requestId: 'extension_synthetic_paired_refund',
    oldItems: [{ ...args.oldItems[0], itemId: refundItem }], newItems: [{ ...args.newItems[0], itemId: refundItem }] };
  const refundedHold = await reserve(refundArgs);
  assert.equal(refundedHold.status, 200);
  const refundPayment = { requestId: refundArgs.requestId, fingerprint: refundedHold.body.result.fingerprint, sessionId: 'cs_test_refunded_extension' };
  assert.equal((await command('bindExtensionPayment', refundPayment)).status, 200);
  const refund = { kind: 'refunded', sessionId: refundPayment.sessionId, paymentIntentId: 'pi_refunded_extension',
    refundId: 're_refunded_extension', refundStatus: 'succeeded', amountPence: 1000, currency: 'GBP' };
  const release = { requestId: refundPayment.requestId, fingerprint: refundPayment.fingerprint, evidence: refund };
  assert.equal((await command('releaseExtension', { ...release, evidence: { ...refund, amountPence: 999 } })).status, 409);
  assert.equal((await command('releaseExtension', release)).body.result.replayed, false);
  assert.equal((await command('releaseExtension', release)).body.result.replayed, true);
  const released = await managerBackend.client.query(inspect, {});
  assert.equal(released.claims.find(row => row.requestId === refundArgs.requestId).holdsStock, false);
  assert.equal(released.reservations.find(row => row.hygglo_order_id === refundBooking).site_item_windows[0].end, returnAt + hour);
  console.log('PASS paired extension reserve and commit: exact funding and capacity, lost reservation response, idempotent settlement, and refund releases only the extension.');
}

async function qualifyAdditionReserve(managerBackend, seed, inspect, call) {
  const flag = 'DBCINEMA_ADDITION_STOCK_RESERVE_EXPERIMENTAL';
  const [originalId, addedId] = await Promise.all([managerBackend.client.mutation(seed, {}), managerBackend.client.mutation(seed, {})]);
  const bookingId = 'synthetic-addition-reserve-booking';
  const hour = 3600000, start = Date.UTC(2031, 0, 1, 10), returnAt = start + 8 * hour;
  const original = { itemId: originalId, start, returnAt, quantity: 1 };
  const added = { ...original, itemId: addedId };
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionOriginal'), { itemId: originalId, bookingId, start, returnAt });
  const args = { bookingId, sourceRevision: 3, fundingSnapshot: 'a'.repeat(64), cardDuePence: 700, creditAppliedPence: 300,
    requestId: 'addition_synthetic_paired_reserve', oldItems: [original], newItems: [original, added] };
  const command = async (operation, input, token = secret) => {
    const response = await fetch(managerBackend.site, { method: 'POST', headers: { 'content-type': 'application/json', 'x-shared-stock-token': token },
      body: JSON.stringify({ version: 1, operation, args: input }) });
    return { status: response.status, body: await response.json() };
  };
  const reserve = input => command('reserveAddition', input);
  assert.equal((await command('reserveAddition', args, 'invalid')).status, 401);
  assert.equal((await reserve(args)).status, 503);
  await run(managerBackend.cli, ['env', 'set', flag, 'true'], { cwd: managerBackend.dir, env: managerBackend.env });
  assert.equal((await reserve({ ...args, newItems: [{ ...original, returnAt: returnAt + hour }, added] })).status, 400);
  assert.equal((await reserve({ ...args, sourceRevision: 2 })).status, 409);
  const [first, second] = await Promise.all([reserve(args), reserve({ ...args, newItems: [added, original] })]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(first.body.result.fingerprint, second.body.result.fingerprint);
  assert.notEqual(first.body.result.replayed, second.body.result.replayed);
  const commandThroughWebsite = { operation: 'reserveAddition', args };
  assert.equal((await call(commandThroughWebsite, true)).status, 'unknown');
  const reserveReplay = await call(commandThroughWebsite);
  assert.equal(reserveReplay.status, 'confirmed');
  assert.deepEqual(reserveReplay.result, { ...first.body.result, replayed: true });
  assert.equal((await reserve({ ...args, fundingSnapshot: 'b'.repeat(64) })).status, 409);
  const payment = { requestId: args.requestId, fingerprint: first.body.result.fingerprint, sessionId: 'cs_test_reserved_addition' };
  assert.equal((await command('bindExtensionPayment', payment)).status, 409);
  assert.equal((await command('bindAdditionPayment', payment)).status, 200);
  assert.equal((await command('bindAdditionPayment', payment)).body.result.replayed, true);
  assert.equal((await command('acquire', { requestId: 'paired-addition-competitor', items: [added] })).status, 409);
  assert.equal((await command('releaseBooking', { bookingId, bookingRevision: 4, eventId: 'event_cancel_while_addition_held', reason: 'booking_cancelled' })).status, 409);
  const physicalReservations = [original, added].map((item, index) => ({
    reservationId: `addition-reservation-${index}`, inventoryUnitId: `addition-unit-${index}`, rmv2ItemId: item.itemId,
    start, end: returnAt + hour, qty: item.quantity, stockWindowVersion: 2, endExclusive: true, turnaroundBufferMinutes: 60,
  }));
  const booking = {
    id: bookingId, revision: 4, status: 'confirmed', start, end: returnAt, physicalReservations, lineItems: [],
    verification: { version: 1, provider: 'didit', status: 'verified', checks: { identity: 'approved', selfie: 'approved', address: 'approved' },
      accountId: 'addition-fixture-account', sessionId: 'addition-fixture-didit', updatedAt: Date.now(), securityReady: true,
      archiveReady: true, requiresDroneLicence: false, droneLicenceStatus: 'not_required', documentsApproved: true, approved: true },
  };
  const publish = async projection => {
    const response = await fetch(managerBackend.site.replace('/shared-stock', '/booking-sync'), { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dbcinema-sync-token': 'synthetic-sync-secret' }, body: JSON.stringify({ booking: projection }) });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await publish(booking)).reason, 'addition_stock_claim_pending');
  const evidence = { kind: 'stripe', sessionId: payment.sessionId, paymentIntentId: 'pi_reserved_addition',
    cardPaidPence: 700, creditUsedPence: 300, currency: 'GBP' };
  const settlement = { requestId: args.requestId, fingerprint: payment.fingerprint, fundingSnapshot: args.fundingSnapshot, evidence };
  const projection = { ...booking, additionStockSettlement: settlement };
  assert.equal((await publish({ ...booking, extensionStockSettlement: settlement })).reason, 'addition_stock_claim_pending');
  assert.equal((await publish({ ...projection, additionStockSettlement: { ...settlement, evidence: { ...evidence, creditUsedPence: 299 } } })).reason, 'addition_stock_mismatch');
  const competing = await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:addExternal'), { itemId: addedId, date: '2031-01-01' });
  assert.equal((await publish(projection)).reason, 'addition_stock_capacity_conflict');
  assert.equal((await managerBackend.client.query(inspect, {})).claims.find(row => row.requestId === args.requestId).holdsStock, true);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:removeExternal'), { reservationId: competing });
  const applied = await publish(projection);
  assert.equal(applied.outcome, 'applied', JSON.stringify(applied));
  assert.equal(applied.additionStockAcknowledgement.paymentVerified, false);
  const replay = await publish(projection);
  assert.equal(replay.outcome, 'unchanged');
  assert.deepEqual(replay.additionStockAcknowledgement, applied.additionStockAcknowledgement);
  const state = await managerBackend.client.query(inspect, {});
  assert.equal(state.claims.find(row => row.requestId === args.requestId).holdsStock, false);
  assert.deepEqual(state.reservations.find(row => row.hygglo_order_id === bookingId).site_item_windows.map(row => row.item_id).sort(), [originalId, addedId].sort());
  assert.equal((await command('releaseAddition', { requestId: args.requestId, fingerprint: payment.fingerprint,
    evidence: { kind: 'expired_unpaid', sessionId: payment.sessionId, sessionStatus: 'expired', paymentStatus: 'unpaid' } })).status, 409);
  assert.equal((await command('releaseBooking', { bookingId, bookingRevision: 3, eventId: 'stale_release_after_addition', reason: 'booking_cancelled' })).status, 409);
  assert.equal((await command('releaseBooking', { bookingId, bookingRevision: 4, eventId: 'release_without_terminal_mirror', reason: 'booking_cancelled' })).status, 409);

  const refundBooking = 'synthetic-addition-refund-booking';
  const [refundOriginalId, refundAddedId] = await Promise.all([managerBackend.client.mutation(seed, {}), managerBackend.client.mutation(seed, {})]);
  await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedExtensionOriginal'), { itemId: refundOriginalId, bookingId: refundBooking, start, returnAt });
  const refundArgs = { ...args, bookingId: refundBooking, requestId: 'addition_synthetic_paired_refund',
    oldItems: [{ ...original, itemId: refundOriginalId }], newItems: [{ ...original, itemId: refundOriginalId }, { ...added, itemId: refundAddedId }] };
  const held = await reserve(refundArgs);
  assert.equal(held.status, 200);
  const refundPayment = { requestId: refundArgs.requestId, fingerprint: held.body.result.fingerprint, sessionId: 'cs_test_refunded_addition' };
  assert.equal((await command('bindAdditionPayment', refundPayment)).status, 200);
  const refundEvidence = { kind: 'refunded', sessionId: refundPayment.sessionId, paymentIntentId: 'pi_refunded_addition', refundId: 're_refunded_addition',
    refundStatus: 'succeeded', amountPence: 700, currency: 'GBP' };
  const release = { requestId: refundPayment.requestId, fingerprint: refundPayment.fingerprint, evidence: refundEvidence };
  assert.equal((await command('releaseAddition', { ...release, evidence: { ...refundEvidence, amountPence: 699 } })).status, 409);
  assert.equal((await command('releaseAddition', release)).body.result.replayed, false);
  assert.equal((await command('releaseAddition', release)).body.result.replayed, true);
  const afterRefund = await managerBackend.client.query(inspect, {});
  assert.equal(afterRefund.claims.find(row => row.requestId === refundArgs.requestId).release_reason, 'addition_terminal');
  assert.equal(afterRefund.reservations.find(row => row.hygglo_order_id === refundBooking).site_item_windows[0].item_id, refundOriginalId);
  await run(managerBackend.cli, ['env', 'set', flag, 'false'], { cwd: managerBackend.dir, env: managerBackend.env });
  console.log('PASS Rental Manager addition authority: reserves only extra stock, blocks competing use, and converts once after exact funding evidence.');
}

async function qualifyPairedCheckout(site, manager) {
  const payment = await startSwapProvider(site);
  const url = new URL(manager.site);
  const readEndpoint = new URL('/dbcinema/storefront-read', url).href;
  const syncEndpoint = new URL('/dbcinema/booking-sync', url).href;
  const config = {
    RMV2_WEBHOOK_URL: 'https://synthetic.convex.site/dbcinema/booking-sync',
    RMV2_WEBHOOK_SECRET: 'synthetic-sync-secret', SHARED_STOCK_WEBSITE_SECRET: secret,
    RMV2_OUTBOUND_ENABLED: 'true', SHARED_STOCK_PAIRED_CHECKOUT_ENABLED: 'true',
    COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT: 'true', COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT: 'true',
    COMPONENT_REPLACEMENT_CUSTOMER_QUOTES_ENABLED: 'true', RENTAL_CHECKOUT_ENABLED: 'true',
    DIDIT_API_KEY: 'synthetic', DIDIT_WORKFLOW_ID: 'synthetic', DIDIT_WEBHOOK_SECRET: 'synthetic',
    DIDIT_APPLICATION_ID: 'synthetic', DIDIT_ENVIRONMENT: 'sandbox', STRIPE_WEBHOOK_SECRET: 'whsec_synthetic',
    STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: 'pmc_synthetic', INVOICE_SECRET: 'synthetic',
    APP_URL: 'https://fixture.invalid', BUSINESS_LEGAL_NAME: 'Fixture', BUSINESS_INVOICE_ADDRESS: 'London',
    RESEND_API_KEY: 'synthetic', RESEND_FROM: 'DB Cinema Rentals <bookings@dbcinemarentals.com>',
    INBOUND_REPLY_ADDRESS: 'rental-replies@dbcinemarentals.com',
    SYNTHETIC_STOCK_READ_ENDPOINT: readEndpoint, SYNTHETIC_STOCK_SYNC_ENDPOINT: syncEndpoint,
  };
  const configFile = path.join(workspace, 'paired-synthetic.env');
  fs.writeFileSync(configFile, Object.entries(config).map(([key,value]) => `${key}=${JSON.stringify(value)}`).join('\n'), {mode:0o600});
  try { await run(site.cli, ['env','set','--force','--from-file',configFile], {cwd:site.dir,env:site.env}); }
  finally { fs.rmSync(configFile,{force:true}); }
  const seed = makeFunctionReference('cross_stock_paired_checkout:seed');
  const inspect = makeFunctionReference('cross_stock_paired_checkout:inspect');
  const issue = makeFunctionReference('componentReplacementQuote:issueForCustomer');
  const accept = makeFunctionReference('componentReplacementQuote:acceptForCustomer');
  const start = makeFunctionReference('checkout:start');
  const finalize = makeFunctionReference('checkout:finalize');
  const webhook = makeFunctionReference('cross_stock_paired_checkout:webhook');
  const seedItem = (name) => manager.client.mutation(makeFunctionReference('cross_stock_fixture:seed'), {name});
  const [body, original, substitute] = await Promise.all(['Paired body','Paired original','Paired substitute'].map(seedItem));
  const kit = await site.client.mutation(seed, {body, original, substitute});
  const day = Math.floor(Date.now()/86400000)*86400000 + 14*86400000;
  const token = 'synthetic-paired-renter-token';
  const customer = { email:'paired@example.invalid', name:'Synthetic Renter', phone:'+44 7700 900123',
    billingAddress:'123 Fixture Street, London SW1A 1AA', billingPostcode:'SW1A 1AA' };
  const makeQuote = async requestId => {
    const capability = require('node:crypto').randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(capability).digest('hex');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=','base64');
    await site.client.action(makeFunctionReference('cross_stock_paired_checkout:stagePhoto'), {hash,email:customer.email,png:Uint8Array.from(png).buffer});
    const item = {listingId:kit.listingId, title:'Synthetic camera kit', qty:1, start:day, end:day, total:100, deposit:0};
    const base = {token, customer, fulfilment:'pickup', pickupTime:'09:00', returnTime:'17:00'};
    const quote = await site.client.action(issue, {input:{...base,items:[{...item,componentReplacementOptionId:kit.optionId}]},requestId});
    await site.client.action(accept, {quoteId:quote.quoteId,token,presentedOffer:quote.offer,accepted:true});
    return {...base,checkoutPhotoCapability:capability,items:[item], deliveryFee:0, expectedTotalDue:quote.offer.totalDuePence/100,
      expectedSavedCardLimit:quote.offer.savedCardLimitPence/100,
      agreement:{name:customer.name,requestId,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,documents:quote.offer.documents.map(({kind,version})=>({kind,version}))},
      replacementQuote:{quoteId:quote.quoteId}};
  };
  const first = await makeQuote('paired-checkout-first-0001');
  const second = await makeQuote('paired-checkout-second-0002');
  const result = await site.client.action(start, first);
  let session = payment.sessions.get(result.sessionId);
  assert(session && session.metadata.pairedReplacementStockVersion === '1', 'real checkout creates a paired Stripe session');
  let state = await site.client.query(inspect, {});
  assert.equal(state.paired[0].state,'bound');
  let remote = await manager.client.query(makeFunctionReference('cross_stock_fixture:inspect'), {});
  assert(remote.claims.some(c => c.holdsStock && c.requestId === `booking_${state.paired[0].bookingId}`), 'Manager holds before payment');
  const retried = await site.client.action(start, first);
  assert.equal(retried.sessionId, session.id, 'retry reuses the same session');
  await assert.rejects(site.client.action(start, {...first, agreement:{...first.agreement, requestId:'paired-checkout-wrong-0003'}}),
    /quote|request|checkout|terms|changed|stock/i, 'a mismatched request cannot reuse the reservation');
  assert.equal((await site.client.action(start, first)).sessionId, session.id, 'mismatched request cannot retire the original session');
  await assert.rejects(site.client.action(start, {...second, agreement:first.agreement}),
    /quote|request|checkout|terms|changed|stock/i, 'a different quote cannot reuse the original reservation');
  assert.equal((await site.client.action(start, first)).sessionId, session.id, 'unrelated quote cannot retire the original session');
  await assert.rejects(site.client.action(start, second), /stock|available|reserve|checkout/i, 'competing checkout cannot reserve the same unit');
  assert.equal(payment.sessions.size,1,'no second Stripe session for unavailable stock');
  // An expiry reported by Stripe releases only the bound unpaid reservation.
  Object.assign(session,{status:'expired',payment_status:'unpaid'});
  const expired = await site.client.action(finalize,{sessionId:session.id});
  assert.equal(expired.expired,true);
  assert.equal((await site.client.action(finalize,{sessionId:session.id})).expired,true,'expiry replay is idempotent');
  state = await site.client.query(inspect,{});
  assert.equal(state.paired[0].state,'released');
  remote = await manager.client.query(makeFunctionReference('cross_stock_fixture:inspect'),{});
  assert(!remote.claims.some(c => c.holdsStock && c.requestId === `booking_${state.paired[0].bookingId}`), 'Manager releases expired stock');
  const next = await site.client.action(start,second);
  session = payment.sessions.get(next.sessionId);
  assert(session, 'released stock can be booked again');
  const paidId = 'pi_synthetic_paired';
  Object.assign(session,{status:'complete',payment_status:'paid',payment_intent:paidId,customer:'cus_synthetic'});
  payment.payments.set(paidId,{id:paidId,status:'succeeded',amount_received:session.amount_total,currency:'gbp',customer:'cus_synthetic',setup_future_usage:'off_session',payment_method:'pm_synthetic'});
  const bodyEvent = JSON.stringify({id:'evt_synthetic_paired',type:'checkout.session.completed',data:{object:session}});
  const sig = new (require('stripe'))('sk_test_synthetic_fixture').webhooks.generateTestHeaderString({payload:bodyEvent,secret:'whsec_synthetic'});
  assert.equal(await site.client.action(webhook,{body:bodyEvent,sig}),true);
  assert.equal(await site.client.action(webhook,{body:bodyEvent,sig}),true,'paid replay is idempotent');
  state = await site.client.query(inspect,{});
  const booking = state.bookings.find(b => b.stripeCheckoutSessionId === session.id);
  assert.equal(booking.status,'pending_verification');
  assert.equal(booking.checkoutPaymentStatus,'paid');
  remote = await manager.client.query(makeFunctionReference('cross_stock_fixture:inspect'),{});
  assert(remote.claims.some(c => c.holdsStock && c.requestId === `booking_${booking._id}`), 'paid pending stock remains held');
  assert.equal((await site.client.action(finalize,{sessionId:session.id})).paid,true);
  await assert.rejects(site.client.action(start, first), /stock|available|reserve|checkout|expired|closed/i,'expired checkout cannot be reused');
  console.log('PAIRED CHECKOUT PASS: real quote, Stripe session, Manager prepayment hold, retry, competitor, expiry replay, rebooking, paid webhook replay and paid pending stock.');
}

async function main() {
  console.log(`HARNESS sha256=${digestEntries(website, ['scripts/test-cross-app-stock-runtime.cjs', 'scripts/lib/stockHarnessProvenance.cjs', 'scripts/lib/stripeTestCheckout.cjs', 'scripts/fixtures/cross-stock-manager.ts.fixture', 'scripts/fixtures/cross-stock-website.ts.fixture', 'scripts/fixtures/cross-stock-bridge.ts.fixture', 'scripts/fixtures/cross-stock-stripe.ts.fixture'])}`);
  const managerBackend = await launch('manager', manager, pairedCheckoutOnly ? 'cross-stock-paired-manager.ts.fixture' : 'cross-stock-manager.ts.fixture');
  for (const [key, value] of [['DBCINEMA_SHARED_STOCK_ENABLED', 'true'], ['SHARED_STOCK_AUTHORITY_EXPERIMENTAL', 'true'], ['SHARED_STOCK_RECEIPT_CONVERSION_EXPERIMENTAL', 'true'], ['DBCINEMA_SHARED_STOCK_SECRET', secret], ['SHARED_STOCK_WEBSITE_SECRET', secret], ['DBCINEMA_WEBHOOK_SECRET', 'synthetic-sync-secret'], ['BETTER_AUTH_SECRET', 'synthetic-auth-secret-12345678901234567890']]) await run(managerBackend.cli, ['env', 'set', key, value], { cwd: managerBackend.dir, env: managerBackend.env });
  const siteBackend = await launch('website', website, 'cross-stock-website.ts.fixture');
  for (const [key, value] of [['ADMIN_TOKEN', 'synthetic-test-admin-only'], ['RENTAL_ITEM_SWAP_ENABLED', 'true'], ['SHARED_STOCK_AUTHORITY_READY', 'enabled'], ['SHARED_STOCK_CHECKOUT_AUTHORITY_READY', 'enabled'], ['SHARED_STOCK_BRIDGE_EXPERIMENTAL', 'true'], ['RMV2_OUTBOUND_ENABLED', 'false'], ['SYNTHETIC_STOCK_SITE', managerBackend.site]]) await run(siteBackend.cli, ['env', 'set', key, value], { cwd: siteBackend.dir, env: siteBackend.env });
  if (pairedCheckoutOnly) { await qualifyPairedCheckout(siteBackend, managerBackend); return; }
  if (catalogueOnly) { await runCatalogue(siteBackend, managerBackend); return; }
  const testKey = process.env.STRIPE_TEST_SECRET_KEY;
  if (testKey) {
    if (!/^(sk|rk)_test_/.test(testKey)) throw Error('Only a Stripe test-mode secret is accepted.');
    const envFile = path.join(workspace, 'test-provider.env');
    fs.writeFileSync(envFile, `STRIPE_SECRET_KEY=${testKey}\n`, { mode: 0o600 });
    try { await run(siteBackend.cli, ['env', 'set', '--from-file', envFile], { cwd: siteBackend.dir, env: siteBackend.env }); } finally { fs.rmSync(envFile, { force: true }); }
  }
  const seed = makeFunctionReference('cross_stock_fixture:seed'), inspect = makeFunctionReference('cross_stock_fixture:inspect'), send = makeFunctionReference('cross_stock_fixture:send');
  if(dateTransferOnly){await runDateTransfer(siteBackend,managerBackend,seed,inspect,send);return;}
  if(firstImportOnly){await runFirstImport(siteBackend,managerBackend,seed,inspect);return;}
  const itemId = await managerBackend.client.mutation(seed, {});
  const start = Date.UTC(2031, 0, 1, 10), returnAt = Date.UTC(2031, 0, 1, 18);
  const request = id => ({ operation: 'acquire', args: { requestId: id, items: [{ itemId, start, returnAt, quantity: 1 }] } });
  const call = (request, loseResponse = false) => siteBackend.client.action(send, { request, site: managerBackend.site, loseResponse });
  if (websiteAdditionOnly) {
    if (testKey) throw Error('Website addition qualification accepts only the simulated payment provider.');
    const provider = await startSwapProvider(siteBackend);
    await startAmendmentSyncProxy(siteBackend, managerBackend);
    const createSwap = async args => {
      const booking = await siteBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedSwap'), args);
      await siteBackend.client.action(makeFunctionReference('cross_stock_fixture:seedSwapVerificationSource'), { bookingId: booking.bookingId });
      await managerBackend.client.mutation(makeFunctionReference('cross_stock_fixture:seedOriginal'), {
        itemId: args.oldManagerId, bookingId: booking.bookingId, start: booking.start, returnAt: booking.returnAt, revision: 0,
      });
      return booking;
    };
    await qualifyWebsiteAddition(siteBackend, managerBackend, seed, inspect, { createSwap }, provider);
    return;
  }
  if (additionAuthorityOnly) { await qualifyAdditionReserve(managerBackend, seed, inspect, call); return; }
  if (extensionAuthorityOnly) { await qualifyExtensionReserve(managerBackend, seed, inspect, call); return; }
  if (substitutionOnly) { await runPaidPendingApproval(siteBackend, managerBackend, seed, inspect, call, { substituted: true }); return; }
  if (noHandoverOnly) { await runNoHandover(siteBackend, managerBackend, seed, inspect); return; }
  if (calendarOnly) {
    await run(siteBackend.cli, ['env', 'set', 'RMV2_EXACT_TERMINAL_STOCK_RECEIPT', 'true'], { cwd: siteBackend.dir, env: siteBackend.env });
    await runPaidPendingCancellation(siteBackend, managerBackend, seed, inspect, call, true);
    await runActiveReturn(siteBackend, managerBackend, seed, inspect, call);
    await runReturnCaseCalendar(siteBackend, managerBackend, seed, inspect, call);
    const provider = await runPaidDeliveryCalendar(siteBackend, managerBackend, seed, inspect, call);
    await qualifyInterruptedDelivery(siteBackend, managerBackend, seed, inspect, call, provider);
    await qualifyExpiredSwapCheckout(siteBackend, managerBackend, seed, inspect, call, provider);
    await runConfirmedCancellationCalendar(siteBackend, managerBackend, seed, inspect, call, provider);
    await qualifyPaidPendingRefund(siteBackend, managerBackend, seed, inspect, call, provider);
    await qualifyMixedFundedDowngrade(siteBackend, managerBackend, seed, inspect, call, provider);
    await qualifyMixedFundedCancellation(siteBackend, managerBackend, seed, inspect, call, provider);
    await runAdminCancellationCalendar(siteBackend, managerBackend, seed, inspect, call, provider);
    await runPaidItemRemovalCalendar(siteBackend, managerBackend, seed, inspect, call, provider);
    await qualifySelectedMixedExtension(siteBackend, managerBackend, seed, inspect, call, provider);
    await qualifyOverdueExtension(siteBackend, managerBackend, seed, inspect, call, provider);
    return;
  }
  if (paidPendingOnly) {
    await runPaidPendingTransition(managerBackend,seed,inspect,call,start,returnAt);
    await runPaidPendingCancellation(siteBackend,managerBackend,seed,inspect,call);
    await runPaidPendingApproval(siteBackend,managerBackend,seed,inspect,call);
    await runPaidPendingApproval(siteBackend, managerBackend, seed, inspect, call, { accountCredit: true });
    await qualifyLatePendingApproval(siteBackend, managerBackend, seed, inspect, call);
    await runActiveReturn(siteBackend,managerBackend,seed,inspect,call);
    return;
  }
  if (managerSwapOnly) {
    await runCompensationTransport(managerBackend, seed, inspect, call, start, returnAt);
    await runZeroSwapTransport(managerBackend, seed, inspect, call, start, returnAt);
    const swapFlow = await runStorefrontSwap(siteBackend, managerBackend, seed, inspect);
    if (testKey) throw Error('Manager swap qualification accepts only the simulated payment provider.');
    await qualifyPaidSwapDelivery(siteBackend, managerBackend, seed, inspect, swapFlow);
    await qualifyActiveSplitBridge(managerBackend, seed, inspect, call);
    await qualifyExtensionReserve(managerBackend, seed, inspect, call);
    await qualifyAdditionReserve(managerBackend, seed, inspect, call);
    return;
  }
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

  await runCompensationTransport(managerBackend, seed, inspect, call, start, returnAt);
  const { oldManagerId, newManagerId, seedSwap, applySwap, inspectSwap, convert, seedOriginal, createSwap, preview, propose, accept, swap, swapDate, proposalArgs, quote, swapId, receipt, acquired, booking, settled } =
    await runStorefrontSwap(siteBackend, managerBackend, seed, inspect);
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
  const { sessions, payments, syntheticRefunds } = await startSwapProvider(siteBackend, testKey);
  const { up, upNew, upOld, upId, upState, upReceipt, finalize } =
    await acceptPaidSwap(siteBackend, managerBackend, seed, { createSwap, preview, propose, accept, inspectSwap }, { sessions, payments }, testKey);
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
  const stockAlert = await siteBackend.client.query(makeFunctionReference('cross_stock_fixture:inspectRisk'), { bookingId: up.bookingId });
  assert.equal(stockAlert?.read, false, 'The current stock incident leaves one unread canonical alert');
  assert.match(stockAlert?.body ?? '', /Rental Manager has not confirmed this stock change/);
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
  await runPaidPendingTransition(managerBackend,seed,inspect,call,start,returnAt);
  await runFirstImport(siteBackend,managerBackend,seed,inspect);
  console.log(`PASS ${testKey?'Stripe sandbox hosted':'simulated provider'} upgrade and actual sync: lost manager response leaves receipt pending; a newer revision and retry acknowledge the already-converted claim.`);
  console.log(`PASS actual exporter, authenticated sync and lost-response recovery for zero-price and ${downgradeCase ? 'Stripe-test downgrade and upgrade' : 'simulated-provider upgrade'} swaps. Test copies override gates and bridge; production HTTPS is not tested.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(cleanup);
