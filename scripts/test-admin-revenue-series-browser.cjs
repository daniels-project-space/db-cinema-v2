const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const browserHelper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", `${browserHelper.slice(0, browserHelper.indexOf("const { ConvexHttpClient }"))};return connect;`)(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-admin-revenue-series-"));
  let server;
  let chrome;
  let client;
  try {
    const entry = `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {AdminDashboard} from './src/components/admin/AdminDashboard';
      const current = new Date();
      const months = Array.from({length:6}, (_, i) => ({
        at: Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - 5 + i, 1),
        rentalPence:0, cashPence:0, creditPence:0, verifiedReceiptCount:0, receiptIssueCount:0,
        receivedPence:0, refundedPence:0, count:0,
      }));
      const dated = [...months];
      dated[1] = {...dated[1], receivedPence:5000, refundedPence:0, cashPence:5000, count:1};
      dated[2] = {...dated[2], receivedPence:0, refundedPence:1000, cashPence:-1000, count:1};
      dated[3] = {...dated[3], receivedPence:1000, refundedPence:1000, cashPence:0, count:2};
      window.__fixtureMonths = dated;
      const panels = {
        authorized:true, receiptsAvailable:true, receiptUnavailableReason:undefined, receiptIssueCount:0, receiptCount:1,
        unassignedReceiptIssueCount:0, verifiedReceiptCount:1, unassignedVerifiedReceiptCount:0, unassignedVerifiedCashPence:0,
        verifiedCashTotalPence:12000, verifiedCreditTotalPence:0,
        months:months.map((month,index)=>index===4?{...month,cashPence:12000,verifiedReceiptCount:1}:month),
        totalPence:12000, cashTotalPence:12000, creditTotalPence:0, partialReceipts:false, partialCatalogue:false, categories:[],
      };
      const summary = {
        authorized:true, awaitingCollection:[], ongoing:[], paidPendingVerification:[], paidPendingVerificationTruncated:false,
        overdueCount:0, itemsOut:0, live:0, views24:0, carts24:0, checkouts24:0, purchases24:0, purchasesPartial:false,
        conversion:0, views7:0, topMisses:[],
      };
      const signed = location.search.includes('empty=1') ? {
        authorized:true, months:months.map(month=>({...month,receivedPence:0,refundedPence:0,cashPence:0,count:0})),
        undated:{receivedPence:0,refundedPence:0,count:0}, checkedBookings:0, incompleteBookings:0, truncated:false,
      } : {
        authorized:true, months:dated, undated:{receivedPence:2000,refundedPence:0,count:1},
        checkedBookings:4, incompleteBookings:location.search.includes('partial=1')?1:0, truncated:location.search.includes('partial=1'),
      };
      window.fixtureData = {
        'analytics.adminSummary':summary,
        'analytics.dashboardPanels':panels,
        'analytics.verifiedCashByMonth':location.search.includes('loading=1')?undefined:signed,
        'analytics.insights':{authorized:true,pageViews:0,uniqueVisitors:0,searchCount:0,cartAdds:0,gaffer:0,noResults:0,interest:0,eventsPartial:false,purchasesPartial:false,pages:[],searches:[],membership:{active:0}},
        'analytics.cartDemand':{authorized:true,total:0,top:[]},
      };
      createRoot(document.getElementById('root')).render(<main className="fixture-root"><AdminDashboard token="fixture" unread={0} alerts={0} onRental={()=>{}} onRentals={()=>{}} onCalendar={()=>{}} onMessages={()=>{}} onReports={()=>{}} onInventory={()=>{}}/></main>);
    `;
    const moduleCss = [];
    await esbuild.build({
      stdin: { contents: entry, resolveDir: root, loader: "tsx" },
      outfile: path.join(directory, "fixture.js"), bundle: true, platform: "browser", format: "iife", jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
      plugins: [{ name: "admin-revenue-series-fixture", setup(build) {
        build.onResolve({ filter: /\.module\.css$/ }, args => ({ path: path.resolve(path.dirname(args.importer), args.path), namespace: "fixture-css" }));
        build.onLoad({ filter: /.*/, namespace: "fixture-css" }, args => {
          const css = fs.readFileSync(args.path, "utf8"); moduleCss.push(css);
          const names = [...new Set([...css.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)].map(match => match[1]))];
          return { loader: "js", contents: `export default ${JSON.stringify(Object.fromEntries(names.map(name => [name, name])))};` };
        });
        build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/SmartImage|\.\/OperationsCalendar|@\/components\/rentals\/RentalKit|@\/lib\/rentalPresentation|@\/lib\/pricing|@\/lib\/rentalKit)$/ }, args => ({ path: args.path, namespace: "fixture-mock" }));
        build.onLoad({ filter: /.*/, namespace: "fixture-mock" }, args => {
          const common = { loader: "jsx", resolveDir: root };
          if (args.path === "convex/react") return { ...common, contents: `export const useQuery=ref=>window.fixtureData[ref];` };
          if (args.path === "@cvx/_generated/api") return { loader: "js", contents: `export const api=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});` };
          if (args.path === "@/components/SmartImage") return { ...common, contents: `import React from 'react';export function SmartImage(){return null;}` };
          if (args.path === "./OperationsCalendar") return { ...common, contents: `import React from 'react';export function OperationsCalendar(){return <div>Rental calendar fixture</div>;}` };
          if (args.path === "@/components/rentals/RentalKit") return { ...common, contents: `import React from 'react';export function RentalKit(){return null;}` };
          if (args.path === "@/lib/rentalPresentation") return { loader: "js", contents: `export const rentalDate=()=>'';export const rentalTitle=value=>value;` };
          if (args.path === "@/lib/pricing") return { loader: "js", contents: `export const formatGbp=value=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(value);` };
          if (args.path === "@/lib/rentalKit") return { loader: "js", contents: `export const groupRentalKitPhotos=()=>[];` };
          throw new Error(`Unexpected fixture import: ${args.path}`);
        });
      } }],
    });
    const css = `${moduleCss.join("\n")}\n*{box-sizing:border-box}body{margin:0;background:#111;color:#eee;font:14px Arial,sans-serif}.fixture-root{max-width:1440px;margin:auto;padding:16px}`;
    server = http.createServer((request, response) => {
      if (request.url === "/fixture.js") { response.setHeader("content-type", "text/javascript"); return response.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
      if (request.url === "/fixture.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
      response.setHeader("content-type", "text/html");
      response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body><div id="root"></div><script src="/fixture.js"></script>');
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const profile = path.join(directory, "chrome");
    chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) { try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { await wait(100); } }
    assert(port, "Temporary Chrome did not start");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable"); await client.cmd("Runtime.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    const waitFor = async expression => { for (let attempt = 0; attempt < 100; attempt++) { if (await client.evaluate(expression)) return; await wait(50); } assert.fail(`Timed out waiting for ${expression}`); };
    await waitFor(`!!document.querySelector('[data-testid="signed-cash-series"] ol')`);

    const desktop = await client.evaluate(`(()=>{
      const series=document.querySelector('[data-testid="signed-cash-series"]');
      const months=[...series.querySelectorAll('li')];
      const dated=[...window.__fixtureMonths];
      const negative=months.find(row=>row.dataset.negative==='true');
      const zero=months.find(row=>row.textContent.includes('£10.00 in')&&row.textContent.includes('£10.00 back'));
      const net=series.querySelector('.signedNet strong');
      return {bookingLabel:document.querySelector('[data-testid="booking-attributed-series"]')?.textContent.includes('Booking-attributed'),
        signedLabel:series.textContent.includes('Signed card cash'),net:net?.textContent,received:series.querySelectorAll('.signedCashSummary strong')[1]?.textContent,
        refunded:series.querySelectorAll('.signedCashSummary strong')[2]?.textContent,negative:negative?.textContent,negativeWidth:negative?.getBoundingClientRect().width,
        zero:zero?.textContent,undated:document.querySelector('[data-testid="signed-cash-undated"]')?.textContent,
        datedNet:net?.textContent,undatedIncludedInHeadline:net?.textContent.includes('60.00'),monthCount:months.length};
    })()`);
    assert.equal(desktop.bookingLabel, true, "The legacy ledger is identified as booking-attributed");
    assert.equal(desktop.signedLabel, true, "Signed provider cash has a separate labelled series");
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Rental revenue"] header').textContent`), /Last 6 months/, "The shared chart heading does not imply one payment-date basis");
    assert.equal(desktop.net, "£40.00", "The dated headline sums transaction months only");
    assert.equal(desktop.received, "£60.00");
    assert.equal(desktop.refunded, "£20.00");
    assert.match(desktop.negative, /−£10\.00/, "A refund-only month remains visibly negative");
    assert.match(desktop.zero, /£0\.00/, "A real receipt/refund offset pair displays zero rather than no data");
    assert.match(desktop.zero, /£10\.00 in · £10\.00 back/, "The offset month exposes both sides of the movement");
    assert.match(desktop.undated, /no transaction month.*£20\.00.*£20\.00 received/s, "Undated money is reported separately");
    assert.equal(desktop.undatedIncludedInHeadline, false, "Undated money cannot change the dated headline");
    assert.equal(desktop.monthCount, 6);
    fs.writeFileSync("/tmp/dbc-admin-revenue-series-desktop.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));

    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    const mobile = await client.evaluate(`(()=>{
      const series=document.querySelector('[data-testid="signed-cash-series"]');
      const items=[...series.querySelectorAll('li')];
      return {viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,
        overflowingItems:items.filter(row=>row.scrollWidth>row.clientWidth+1).map(row=>({text:row.innerText,width:row.clientWidth,scroll:row.scrollWidth})),
        negative:items.find(row=>row.dataset.negative==='true')?.querySelector('strong')?.textContent,
        net:series.querySelector('.signedNet strong')?.textContent};
    })()`);
    assert(mobile.scrollWidth <= mobile.viewport, `No horizontal page overflow on mobile: ${JSON.stringify(mobile)}`);
    assert.deepEqual(mobile.overflowingItems, [], `Numeric month cells remain within their cards at mobile width: ${JSON.stringify(mobile)}`);
    assert.equal(mobile.negative, "−£10.00");
    assert.equal(mobile.net, "£40.00");
    await client.evaluate(`document.querySelector('[data-testid="signed-cash-series"]').scrollIntoView({block:'start'})`);
    fs.writeFileSync("/tmp/dbc-admin-revenue-series-mobile.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?empty=1` });
    await waitFor(`!!document.querySelector('[data-testid="signed-cash-series"] ol')`);
    const empty = await client.evaluate(`(()=>({headline:document.querySelector('[data-testid="signed-cash-series"] .signedNet strong')?.textContent,
      monthValues:[...document.querySelectorAll('[data-testid="signed-cash-series"] li strong')].map(node=>node.textContent),
      message:document.querySelector('[data-testid="signed-cash-series"] .seriesEmpty')?.textContent}))()`);
    assert.equal(empty.headline, "—", "No verified event data is not displayed as a cash value of zero");
    assert(empty.monthValues.every(value => value === "—"), `Empty months remain unknown: ${JSON.stringify(empty)}`);
    assert.match(empty.message, /No verified card activity/);

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?partial=1` });
    await waitFor(`!!document.querySelector('[data-testid="signed-cash-series"] ol')`);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="signed-cash-series"]').textContent`), /rentals need payment reconciliation/);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="signed-cash-series"]').textContent`), /reporting limit reached/);
    console.log("PASS admin revenue series: booking-attributed and signed cash remain separate; dated totals exclude undated events; refunds render below zero; offset cash shows £0 only when verified events exist; empty periods show no value; mobile cards fit; incomplete/truncated coverage is labelled.");
  } finally {
    if (client) { client.close(); if (process.env.DBC_CDP_URL) await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`).catch(() => {}); }
    if (chrome && chrome.exitCode === null) { const finished = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await finished; }
    if (server) await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
