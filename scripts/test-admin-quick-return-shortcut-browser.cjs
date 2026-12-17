const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");

const root = path.resolve(__dirname, "..");
const browserHelper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", `${browserHelper.slice(0, browserHelper.indexOf("const { ConvexHttpClient }"))};return connect;`)(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-quick-return-shortcut-"));
  let server;
  let chrome;
  let client;
  try {
    const activeRental = { id: "booking-active", title: "Sony FX3 camera", status: "active", start: Date.UTC(2030, 0, 2), end: Date.UTC(2030, 0, 4), quantity: 1 };
    const confirmedRental = { id: "booking-confirmed", title: "Sony 24–70mm lens", status: "confirmed", start: Date.UTC(2030, 0, 6), end: Date.UTC(2030, 0, 7), quantity: 1 };
    const account = { id: "account-fixture", email: "verified@example.invalid", name: "Verified renter", tier: "standard", override: "automatic", encoreOverride: "automatic", encoreLevel: null, earnedEncoreLevel: 0, blocked: false, blockedReason: "", hasSubscription: false, subscriptionTier: null, verified: true, verifiedUntil: Date.now() + 86400000, avatarUrl: null };
    const detail = {
      ...account,
      phone: "+44 7700 900123",
      createdAt: Date.UTC(2029, 0, 1),
      hasBillingCustomer: false,
      membershipStatus: null,
      membershipActive: false,
      paidThrough: null,
      cancelAtPeriodEnd: false,
      verificationExpiresAt: account.verifiedUntil,
      credit: 0,
      refundCredit: 0,
      rentals: [activeRental, confirmedRental],
      rentalsMore: false,
      conversations: [{ id: "support-fixture", bookingId: null, lastMessage: "Can you help?", updatedAt: Date.now(), unread: 0 }, { id: "rental-thread-active", bookingId: "booking-active", lastMessage: "Ready to return the kit.", updatedAt: Date.now(), unread: 0 }, { id: "rental-thread-confirmed", bookingId: "booking-confirmed", lastMessage: "Question about the lens.", updatedAt: Date.now(), unread: 0 }],
      notes: [],
    };
    const entry = `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{AccountAdmin}from'./src/components/admin/AccountAdmin';window.fixtureState={authorized:true,account:${JSON.stringify(account)},detail:${JSON.stringify(detail)}};window.renderRoot=createRoot(document.getElementById('root'));function Fixture(){const[,setRevision]=useState(0);window.refreshFixture=patch=>{window.fixtureState={...window.fixtureState,...patch};setRevision(value=>value+1)};return <AccountAdmin token="synthetic-admin"/>}window.renderRoot.render(<Fixture/>);`;
    const moduleStyles = [];
    await esbuild.build({
      stdin: { contents: entry, resolveDir: root, loader: "tsx" },
      outfile: path.join(directory, "fixture.js"),
      bundle: true,
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
      plugins: [{ name: "account-admin-quick-return-fixture", setup(build) {
        build.onResolve({ filter: /\.module\.css$/ }, args => ({ path: path.resolve(path.dirname(args.importer), args.path), namespace: "fixture" }));
        build.onResolve({ filter: /^convex\/react$|^convex\/server$|^@cvx\/_generated\/api$|^@cvx\/_generated\/dataModel$|^@\/lib\/pricing$|^@\/components\/SmartImage$|^@\/components\/management\/AdminInvoiceLibrary$|^@\/components\/rentals\/RentalConversation$|^@\/components\/rentals\/RentalExtensionPanel$|^@\/components\/rentals\/RentalVerificationSummary$|^@\/components\/rentals\/SavedCardCharges$|^\.\/(AccountDocuments|AccountCreditPanel|PrivateVerificationPortrait|MembershipInvoiceRecovery|PossibleRestrictedIdentityMatch|AdminCaseMatches|AdminCheckoutBasket|AdminControlFinder|AdminGaffer|GuestRentalClaimRecovery|RentalVerificationSummary|RentalOrderTools)$/ }, args => ({ path: args.path, namespace: "fixture" }));
        build.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
          if (args.path === "convex/server") return { loader: "js", resolveDir: root, contents: `export const getFunctionName=ref=>ref;` };
          if (args.path === "convex/react") return { loader: "jsx", resolveDir: root, contents: `export const useConvex=()=>({query:async()=>null});export const useQuery=(ref,args)=>{if(args==='skip')return undefined;if(ref==='accountAdmin.directoryAccess')return window.fixtureState.authorized;if(ref==='accountAdmin.detail')return window.fixtureState.detail;if(ref==='accountAdmin.verificationReviews')return {accountId:args.accountId,items:[]};if(ref==='accountAdmin.history')return {accountId:args.accountId,items:[]};if(ref==='accountAdmin.directoryMetrics')return [{id:window.fixtureState.account.id,activeRentals:1,activeRentalsMore:false,credit:0,unreadMessages:0,lastMessage:'Can you help?'}];if(ref==='privateVerificationPortrait.availability')return false;if(ref==='accountAdmin.possibleRestrictedIdentityMatchesForAccount')return {matches:[],more:false};return null};export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));export const usePaginatedQuery=ref=>({results:ref==='accountAdmin.directory'&&window.fixtureState.authorized?[window.fixtureState.account]:[],status:'Exhausted',loadMore:()=>{}});export const useMutation=()=>async()=>({});export const useAction=()=>async()=>({});` };
          if (args.path.endsWith("_generated/api")) return { loader: "js", resolveDir: root, contents: `export const api=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});` };
          if (args.path.endsWith("_generated/dataModel")) return { loader: "js", resolveDir: root, contents: "export {};" };
          if (args.path.includes("RentalOrderTools")) return { loader: "jsx", resolveDir: root, contents: `import React,{useState}from'react';export function RentalOrderTools({bookingId}){const rental=window.fixtureState.detail.rentals.find(row=>row.id===bookingId);const[open,setOpen]=useState(false);return <div data-testid="owner-rental-tools" data-booking-id={bookingId}><details data-testid="rental-action-group-handover"><summary>Pickup &amp; return</summary>{rental?.status==='active'&&<button type="button" data-testid="rental-action-return" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>Review equipment return</button>}</details>{open&&<div role="dialog" data-testid="fixture-return-form" data-booking-id={bookingId}>Return inspection</div>}</div>}` };
          if (args.path.includes("pricing")) return { loader: "js", resolveDir: root, contents: `export const formatGbp=value=>'£'+Number(value||0).toFixed(2);` };
          if (args.path.includes("SmartImage")) return { loader: "js", resolveDir: root, contents: `export const SmartImage=()=>null;` };
          if (args.path.endsWith(".module.css")) {
            const css = fs.readFileSync(args.path, "utf8"); moduleStyles.push(css);
            const names = [...new Set([...css.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)].map(match => match[1]))];
            return { loader: "js", resolveDir: root, contents: `export default ${JSON.stringify(Object.fromEntries(names.map(name => [name, name])))};` };
          }
          const names = args.path.endsWith("AdminControlFinder") ? ["AccountControlSearch"] : args.path.endsWith("PossibleRestrictedIdentityMatch") ? ["PossibleRestrictedIdentityAccountMatches"] : [path.basename(args.path).replace(/\.tsx?$/, "")];
          return { loader: "js", resolveDir: root, contents: names.map(name => `export const ${name}=()=>null;`).join("") };
        });
      }}],
    });
    const globalCss = (await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css;
    server = http.createServer((request, response) => {
      if (request.url === "/fixture.js") { response.setHeader("content-type", "text/javascript"); return response.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
      if (request.url === "/fixture.css") { response.setHeader("content-type", "text/css"); return response.end(`${globalCss}\n${moduleStyles.join("\n")}`); }
      response.setHeader("content-type", "text/html"); response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body style="background:#111;color:white"><div id="root"></div><script src="/fixture.js"></script>');
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const profile = path.join(directory, "chrome");
    chrome = spawn(process.env.DBC_CHROME_PATH || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) { try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { await wait(100); } }
    assert(port, "Temporary Chrome did not start");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Runtime.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    const waitFor = async expression => { for (let attempt = 0; attempt < 100; attempt++) { if (await client.evaluate(expression)) return; await wait(50); } assert.fail(`Timed out waiting for ${expression}`); };
    await waitFor(`!!document.querySelector('[aria-label="Customer conversations"]')`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-quick-mark-returned"]')`), false, "The support-thread fallback does not surface an unrelated default rental return");
    await client.evaluate(`(()=>[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera'))?.click())()`);
    await waitFor(`!!document.querySelector('[data-testid="admin-quick-mark-returned"]')`);
    const initial = await client.evaluate(`(()=>({button:document.querySelector('[data-testid="admin-quick-mark-returned"]')?.getAttribute('aria-label'),scrollWidth:document.documentElement.scrollWidth,width:innerWidth}))()`);
    assert.equal(initial.button, "Open return review for Sony FX3 camera", "The verified renter’s selected active rental gets a clearly named return-review shortcut");
    assert(initial.scrollWidth <= initial.width, `The shortcut fits at mobile width: ${JSON.stringify(initial)}`);
    await client.evaluate(`document.querySelector('[data-testid="admin-mobile-profile-tab"]').click()`);
    await waitFor(`document.querySelector('[data-testid="admin-quick-mark-returned"]')?.getBoundingClientRect().width>0`);
    fs.writeFileSync("/tmp/dbc-admin-quick-return-mobile.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));

    await client.evaluate(`document.querySelector('[data-testid="admin-quick-mark-returned"]').click()`);
    await waitFor(`!!document.querySelector('[data-testid="fixture-return-form"]')`);
    const opened = await client.evaluate(`(()=>({selected:document.querySelector('[data-testid="admin-managed-rental-select"]')?.value,dialog:document.querySelector('[data-testid="fixture-return-form"]')?.dataset.bookingId,shortcut:!!document.querySelector('[data-testid="admin-quick-mark-returned"]'),returnButtons:document.querySelectorAll('[data-testid="rental-action-return"]').length,groupOpen:document.querySelector('[data-testid="rental-action-group-handover"]')?.open}))()`);
    assert.deepEqual(opened, { selected: "booking-active", dialog: "booking-active", shortcut: false, returnButtons: 1, groupOpen: true }, "The shortcut opens the selected rental’s existing return action once and hides itself while the action tray is open");

    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-confirmed');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await waitFor(`document.querySelector('[data-testid="admin-managed-rental-select"]')?.value==='booking-confirmed'`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="fixture-return-form"]')`), false, "Switching rentals unmounts the prior return form");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-action-return"]')`), false, "The prior rental’s return control is not reused for a different rental");

    await client.evaluate(`document.querySelector('[data-testid="admin-account-section-rentals"]').click()`);
    await waitFor(`!!document.querySelector('[data-testid="admin-quick-mark-returned"]')`);
    await client.evaluate(`window.refreshFixture({account:{...window.fixtureState.account,verified:false},detail:{...window.fixtureState.detail,verified:false}})`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-quick-mark-returned"]')`), true, "An already active rental can still be returned when its account badge has expired");
    await client.evaluate(`(()=>[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'))?.click())()`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-quick-mark-returned"]')`), false, "The shortcut only follows the explicitly selected active rental thread");
    await client.evaluate(`(()=>[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony 24–70mm lens'))?.click())()`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-quick-mark-returned"]')`), false, "Confirmed, not-yet-active rentals do not get the return shortcut");
    await client.evaluate(`window.refreshFixture({authorized:false})`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-quick-mark-returned"]')`), false, "The shortcut is absent without admin directory authorization");
    console.log("PASS admin quick-return shortcut: an explicit active rental thread opens the canonical return action once; switching rentals closes/re-scopes it; support and non-active threads do not show it; expired badge and unauthorized cases are handled correctly.");
  } finally {
    if (client) { client.close(); if (process.env.DBC_CDP_URL) await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`).catch(() => {}); }
    if (chrome && chrome.exitCode === null) { const finished = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await finished; }
    if (server) await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
