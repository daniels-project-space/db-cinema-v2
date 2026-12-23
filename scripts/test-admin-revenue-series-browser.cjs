const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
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
      const fixtureFx3Image='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 160 100%22%3E%3Crect width=%22160%22 height=%22100%22 fill=%22%231c1b19%22/%3E%3Crect x=%2240%22 y=%2218%22 width=%2280%22 height=%2264%22 rx=%228%22 fill=%22%23c99b67%22/%3E%3Ccircle cx=%2280%22 cy=%2250%22 r=%2224%22 fill=%22%23111214%22/%3E%3Ccircle cx=%2280%22 cy=%2250%22 r=%2215%22 fill=%22%23394b56%22/%3E%3C/svg%3E';
      const dated = [...months];
      dated[1] = {...dated[1], receivedPence:5000, refundedPence:0, cashPence:5000, count:1};
      dated[2] = {...dated[2], receivedPence:0, refundedPence:1000, cashPence:-1000, count:1};
      dated[3] = {...dated[3], receivedPence:1000, refundedPence:1000, cashPence:0, count:2};
      window.__fixtureMonths = dated;
      const panels = {
        authorized:true, receiptsAvailable:true, receiptUnavailableReason:undefined, receiptIssueCount:0, receiptCount:1,
        unassignedReceiptIssueCount:0, verifiedReceiptCount:1, unassignedVerifiedReceiptCount:0, unassignedVerifiedCashPence:0,
        verifiedCashTotalPence:12000, verifiedCreditTotalPence:13000,
        months:months.map((month,index)=>index===4?{...month,cashPence:12000,verifiedReceiptCount:1}:month),
        totalPence:12000, cashTotalPence:12000, creditTotalPence:13000, partialReceipts:false, partialCatalogue:false, categories:[],
      };
      const summary = {
        authorized:true, awaitingCollection:[], ongoing:[{
          _id:'partial-custody-rental',status:'active',customerName:'Partial collection fixture',guestEmail:'collected@example.invalid',
          kit:[],calendarLines:[
            {title:'Collected camera',start:Date.UTC(2027,0,2),end:Date.UTC(2027,0,3),qty:1,handedOver:1,returnTime:'18:00'},
            {title:'Uncollected lens',start:Date.UTC(2027,0,2),end:Date.UTC(2027,0,7),qty:1,handedOver:0,returnTime:'14:30'},
          ],
          start:Date.UTC(2027,0,2),end:Date.UTC(2027,0,7),items:'Collected camera and uncollected lens',verification:'verified',
          fulfilment:'pickup',pickupTime:'09:00',returnDay:Date.UTC(2027,0,3),returnTime:'18:00',overdue:true,deadlineNeedsReview:false,unrecordedPickupUnits:2,
        }], paidPendingVerification:[{
          _id:'paid-pending-addition',status:'pending_verification',customerName:'Fixture renter',guestEmail:'fixture@example.invalid',
          kit:[
            {listingId:'sony-fx3',title:'Sony FX3 body',qty:1,heroImage:fixtureFx3Image},
            {listingId:'sony-fx3',title:'Sony FX3 body',qty:1,heroImage:fixtureFx3Image},
            {listingId:'sony-fx3',title:'Sony FX3 body · later period',qty:1,start:Date.UTC(2027,0,10),end:Date.UTC(2027,0,11),heroImage:fixtureFx3Image},
          ],
          calendarLines:[{title:'Sony FX3 body',start:Date.UTC(2027,0,2),end:Date.UTC(2027,0,3),qty:2}],
          start:Date.UTC(2027,0,2),end:Date.UTC(2027,0,3),items:'Sony FX3 body',verification:'pending',
          fulfilment:'collection',pickupTime:'09:00',returnTime:'17:00',overdue:false,deadlineNeedsReview:false,
        }], paidPendingVerificationTruncated:false,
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
      createRoot(document.getElementById('root')).render(<main className="fixture-root"><AdminDashboard token="fixture" unread={0} alerts={2} onRental={()=>{}} onRentals={()=>{}} onCalendar={()=>{}} onMessages={()=>{}} onReviewQueue={()=>{window.__dashboardReviewOpened=true}} onReports={()=>{}} onInventory={()=>{}}/></main>);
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
        build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/SmartImage|\.\/OperationsCalendar|@\/components\/rentals\/RentalKit|@\/lib\/rentalPresentation|@\/lib\/pricing)$/ }, args => ({ path: args.path, namespace: "fixture-mock" }));
        build.onLoad({ filter: /.*/, namespace: "fixture-mock" }, args => {
          const common = { loader: "jsx", resolveDir: root };
          if (args.path === "convex/react") return { ...common, contents: `export const useQuery=ref=>window.fixtureData[ref];
            export const usePaginatedQuery=()=>{const data=window.fixtureData['analytics.verifiedCashByMonth'];
              if (!data) return {status:'LoadingFirstPage',results:[],loadMore:()=>{}};
              const attributionDate=new Date(data.months[4].at).toISOString().slice(0,7)+'-01';
              const timing={dated:data.months.map(m=>({date:new Date(m.at).toISOString().slice(0,7)+'-01',receivedPence:m.receivedPence,refundedPence:m.refundedPence,count:m.count})),undated:data.undated};
              return {status:data.truncated?'CanLoadMore':'Exhausted',results:[{timing,creditAttribution:{date:attributionDate,pence:data.checkedBookings?13000:0},bookingAttribution:{date:attributionDate,cashPence:data.checkedBookings?12000:0,creditPence:data.checkedBookings?13000:0}},...Array.from({length:Math.max(0,data.incompleteBookings)},()=>({timing:null}))],loadMore:()=>{}};
            }` };
          if (args.path === "@cvx/_generated/api") return { loader: "js", contents: `export const api=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});` };
          if (args.path === "@/components/SmartImage") return { ...common, contents: `import React from 'react';export function SmartImage({src,alt,className}){return <img src={src} alt={alt} className={className}/>;}` };
          if (args.path === "./OperationsCalendar") return { ...common, contents: `import React from 'react';export function OperationsCalendar(){return <div>Rental calendar fixture</div>;}` };
          if (args.path === "@/components/rentals/RentalKit") return { ...common, contents: `import React from 'react';export function RentalKit(){return null;}` };
          if (args.path === "@/lib/rentalPresentation") return { loader: "js", contents: `export const rentalDate=()=>'';export const rentalTitle=value=>value;` };
          if (args.path === "@/lib/pricing") return { loader: "js", contents: `export const formatGbp=value=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(value);` };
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
    chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) { try { port = global.__dbcLaunch0.port; } catch { await wait(100); } }
    assert(port, "Temporary Chrome did not start");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable"); await client.cmd("Runtime.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    const waitFor = async expression => { for (let attempt = 0; attempt < 100; attempt++) { if (await client.evaluate(expression)) return; await wait(50); } assert.fail(`Timed out waiting for ${expression}`); };
    await waitFor(`!!document.querySelector('[data-testid="signed-cash-series"] ol')`);

    const rentalCard = await client.evaluate(`(()=>{
      const card=document.querySelector('[aria-label="Paid · not confirmed"] .rental');
      const images=card?.querySelectorAll('.rentalPhotos .rentalPhoto')||[];
      return {imageCount:images.length,alt:images[0]?.querySelector('img')?.alt,badge:images[0]?.querySelector('span')?.textContent,
        caption:card?.querySelector('.kitSummary small')?.textContent.trim(),status:card?.querySelector('.customer > span')?.textContent.trim(),
        stripWidth:card?.querySelector('.rentalPhotos')?.scrollWidth,stripClientWidth:card?.querySelector('.rentalPhotos')?.clientWidth};
    })()`);
    assert.equal(rentalCard.imageCount, 1, "A paid pending rental with repeated/split-period FX3 lines shows one listing photo");
    assert.equal(rentalCard.alt, "Sony FX3 body");
    assert.equal(rentalCard.badge, "×2", "The strip badge reports maximum simultaneous stock, not units across separate periods");
    assert.equal(rentalCard.caption, "2 units · 1 listing", "The summary caption agrees with the image strip");
    assert.match(rentalCard.status, /Verification pending · not confirmed/);
    const activeHandover = `document.querySelector('[aria-label="Current rentals"] .kitDetails')`;
    await client.evaluate(`(${activeHandover}).open=true`);
    const activeHandoverCopy = await client.evaluate(`(${activeHandover}).innerText`);
    assert.match(activeHandoverCopy, /Latest return · 3 Jan · 18:00 London time/);
    assert.doesNotMatch(activeHandoverCopy, /7 Jan|14:30/, 'The handover details use the collected item’s deadline.');
    const activeStatus = `document.querySelector('[aria-label="Current rentals"] .customer').innerText`;
    assert.match(await client.evaluate(activeStatus),/Return overdue/);
    assert.match(await client.evaluate(activeStatus),/2 units without a pickup record/);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review queue · 2 to review').click()`);
    assert.equal(await client.evaluate('window.__dashboardReviewOpened'),true,'The dashboard operational count opens the review queue');
    fs.writeFileSync("/tmp/dbc-admin-rental-photo-summary-desktop.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));

    const desktop = await client.evaluate(`(()=>{
      const series=document.querySelector('[data-testid="signed-cash-series"]');
      const months=[...series.querySelectorAll('li')];
      const dated=[...window.__fixtureMonths];
      const negative=months.find(row=>row.dataset.negative==='true');
      const zero=months.find(row=>row.textContent.includes('£10.00 in')&&row.textContent.includes('£10.00 back'));
      const net=series.querySelector('.signedNet strong');
      const booking=document.querySelector('[data-testid="booking-attributed-series"]');
      return {bookingLabel:booking?.textContent.includes('Booking-attributed'),
        bookingCash:booking?.querySelector('.receiptTotal')?.textContent,
        creditLabel:booking?.textContent.includes('Account credit · separate'),
        creditAmount:booking?.querySelector('.receiptSummary > div:nth-child(2) strong')?.textContent,
        signedLabel:series.textContent.includes('Signed card cash'),net:net?.textContent,received:series.querySelectorAll('.signedCashSummary strong')[1]?.textContent,
        refunded:series.querySelectorAll('.signedCashSummary strong')[2]?.textContent,negative:negative?.textContent,negativeWidth:negative?.getBoundingClientRect().width,
        zero:zero?.textContent,undated:document.querySelector('[data-testid="signed-cash-undated"]')?.textContent,
        datedNet:net?.textContent,undatedIncludedInHeadline:net?.textContent.includes('60.00'),monthCount:months.length};
    })()`);
    assert.equal(desktop.bookingLabel, true, "The legacy ledger is identified as booking-attributed");
    assert.equal(desktop.bookingCash, "£120.00", "The booking-attributed headline remains the original net cash, not cash plus credit use");
    assert.equal(desktop.creditLabel, true, "Account-credit use is visibly labelled as a separate amount");
    assert.equal(desktop.creditAmount, "£130.00", "Converted and redeemed credit remains visible without being added to cash revenue");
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

    for (const width of [320, 390, 641, 768, 1250, 1251, 1280, 1440]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      await client.evaluate(`document.querySelector(".fixture-root").style.marginLeft=${width >= 1024 ? "\"200px\"" : "\"0\""}`);
      const metrics = await client.evaluate(`(()=>{const grid=document.querySelector('[aria-label="Rental operations"] .metrics');const cards=[...grid.children].map(card=>{const r=card.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,width:r.width,scrollWidth:card.scrollWidth,clientWidth:card.clientWidth,scrollHeight:card.scrollHeight,clientHeight:card.clientHeight}});const bounds=grid.getBoundingClientRect();return {cards,right:bounds.right}})()`);
      assert.equal(metrics.cards.length, 6);
      assert(Math.abs(metrics.cards[4].top-metrics.cards[5].top)<1, `${width}px final dashboard metrics share a row: ${JSON.stringify(metrics)}`);
      assert(Math.abs(metrics.cards[5].right-metrics.right)<1, `${width}px dashboard metrics use the full row: ${JSON.stringify(metrics)}`);
      assert(Math.abs(metrics.cards[4].width-metrics.cards[5].width)<1, `${width}px final dashboard metrics have equal width: ${JSON.stringify(metrics)}`);
      assert(metrics.cards.every(card=>card.scrollWidth<=card.clientWidth+1), `${width}px metric text fits: ${JSON.stringify(metrics)}`);
      assert(metrics.cards.every(card=>card.scrollHeight<=card.clientHeight+1), `${width}px metric text fits vertically: ${JSON.stringify(metrics)}`);
      if (width === 320 || width === 768 || width === 1440) fs.writeFileSync(`/tmp/dbc-admin-dashboard-metrics-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }

    await client.evaluate(`document.querySelector(".fixture-root").style.marginLeft="0"`);
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    const mobileRentalCard = await client.evaluate(`(()=>{
      const card=document.querySelector('[aria-label="Paid · not confirmed"] .rental');
      const strip=card?.querySelector('.rentalPhotos');
      return {viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,caption:card?.querySelector('.kitSummary small')?.textContent.trim(),
        imageCount:card?.querySelectorAll('.rentalPhotos .rentalPhoto').length,stripWidth:strip?.scrollWidth,stripClientWidth:strip?.clientWidth};
    })()`);
    assert(mobileRentalCard.scrollWidth <= mobileRentalCard.viewport, `Dashboard cards do not create mobile page overflow: ${JSON.stringify(mobileRentalCard)}`);
    assert.equal(mobileRentalCard.caption, "2 units · 1 listing");
    assert.equal(mobileRentalCard.imageCount, 1);
    assert(mobileRentalCard.stripWidth <= mobileRentalCard.stripClientWidth + 1, "The single-listing image strip stays within its mobile card");
    assert.match(await client.evaluate(`(${activeHandover}).innerText`), /Latest return · 3 Jan · 18:00 London time/);
    assert.match(await client.evaluate(activeStatus),/2 units without a pickup record/);
    await client.evaluate(`document.querySelector('[aria-label="Paid · not confirmed"] .rental').scrollIntoView({block:'start'})`);
    fs.writeFileSync("/tmp/dbc-admin-rental-photo-summary-mobile.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    const mobile = await client.evaluate(`(()=>{
      const series=document.querySelector('[data-testid="signed-cash-series"]');
      const booking=document.querySelector('[data-testid="booking-attributed-series"]');
      const items=[...series.querySelectorAll('li')];
      return {viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,
        bookingWidth:booking?.clientWidth,bookingScrollWidth:booking?.scrollWidth,
        bookingCash:booking?.querySelector('.receiptTotal')?.textContent,
        creditLabel:booking?.textContent.includes('Account credit · separate'),
        creditAmount:booking?.querySelector('.receiptSummary > div:nth-child(2) strong')?.textContent,
        overflowingItems:items.filter(row=>row.scrollWidth>row.clientWidth+1).map(row=>({text:row.innerText,width:row.clientWidth,scroll:row.scrollWidth})),
        negative:items.find(row=>row.dataset.negative==='true')?.querySelector('strong')?.textContent,
        net:series.querySelector('.signedNet strong')?.textContent};
    })()`);
    assert(mobile.scrollWidth <= mobile.viewport, `No horizontal page overflow on mobile: ${JSON.stringify(mobile)}`);
    assert.deepEqual(mobile.overflowingItems, [], `Numeric month cells remain within their cards at mobile width: ${JSON.stringify(mobile)}`);
    assert.equal(mobile.negative, "−£10.00");
    assert.equal(mobile.net, "£40.00");
    assert(mobile.bookingScrollWidth <= mobile.bookingWidth + 1, "The booking revenue card has no horizontal overflow on mobile");
    assert.equal(mobile.bookingCash, "£120.00", "Mobile keeps the cash headline separate from credit use");
    assert.equal(mobile.creditLabel, true);
    assert.equal(mobile.creditAmount, "£130.00");
    await client.evaluate(`document.querySelector('[data-testid="booking-attributed-series"]').scrollIntoView({block:'start'})`);
    fs.writeFileSync("/tmp/dbc-admin-revenue-credit-mobile.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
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
    console.log("PASS admin revenue series: booking-attributed cash and account-credit use remain separate; dated totals exclude undated events; refunds render below zero; offset cash shows £0 only when verified events exist; empty periods show no value; mobile cards fit; incomplete/truncated coverage is labelled.");
  } finally {
    if (client) { client.close(); if (process.env.DBC_CDP_URL) await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`).catch(() => {}); }
    if (chrome && chrome.exitCode === null) { const finished = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await finished; }
    if (server) await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
