const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const { NextRequest } = require("next/server");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");
const root = path.resolve(__dirname, "..");
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  process.env.NEXT_PUBLIC_CONVEX_URL = "https://fixture.invalid";
  setMock("convex/browser", { ConvexHttpClient: class {
    async query(ref, { token }) {
      assert.equal(ref, "adminAuth.verify");
      return { ok: token === "fixture" };
    }
  } });
  const searchConsole = load("src/app/api/admin/search-console/route.ts");
  const searchRequest = (token, days) => new NextRequest("https://fixture.invalid/api/admin/search-console", {
    method: "POST",
    body: JSON.stringify({ token, days }),
  });
  const oauthKeys = ["CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN"].map(key => "GOOGLE_SEARCH_CONSOLE_" + key);
  for (const key of oauthKeys) delete process.env[key];
  assert.equal((await (await searchConsole.POST(searchRequest("fixture", 7))).json()).status, "not_configured");
  for (const key of oauthKeys) process.env[key] = "fixture-test-credential";
  let googleMode = "ready";
  const googleCalls = [];
  const nativeFetch = global.fetch;
  global.fetch = async (target, options) => {
    const url = new URL(target);
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return nativeFetch(target, options);
    googleCalls.push(url.hostname);
    if (url.hostname === "oauth2.googleapis.com") {
      assert.equal(url.pathname, "/token");
      assert.equal(options.body.get("grant_type"), "refresh_token");
      if (googleMode === "offline") throw Error("offline");
      if (googleMode === "rejected") return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({ access_token: "fixture-access-token" });
    }
    assert.equal(url.hostname, "www.googleapis.com");
    assert.equal(url.pathname, "/webmasters/v3/sites/https%3A%2F%2Fdbcinemarentals.com%2F/searchAnalytics/query");
    assert.equal(options.headers.Authorization, "Bearer fixture-access-token");
    const query = JSON.parse(options.body);
    assert.equal(query.type, "web");
    assert.equal(query.dataState, "final");
    if (googleMode === "malformed") return Response.json({ rows: [{}] });
    if (googleMode === "empty") return Response.json({ responseAggregationType: "byProperty" });
    const [dimension] = query.dimensions;
    const key = dimension === "date" ? query.startDate : dimension === "query" ? "cinema camera rental" : "https://dbcinemarentals.com/gear";
    if (googleMode === "zero") return Response.json({ rows: dimension === "date" ? [{keys:[key],clicks:0,impressions:0,ctr:0,position:0}] : [] });
    const rows = [{ keys: [key], clicks: 4, impressions: 120, ctr: 4 / 120, position: 3 }];
    if (dimension === "date") rows.push({ keys: [query.endDate], clicks: 0, impressions: 10, ctr: 0, position: 5 });
    if (dimension === "date" && googleMode === "duplicate-day") rows.push({ ...rows[0] });
    if (dimension === "date" && googleMode === "outside-range") rows.push({ ...rows[0], keys: ["2000-01-01"] });
    if (dimension === "date" && googleMode === "invalid-day") rows.push({ ...rows[0], keys: [query.startDate + "T00:00:00Z"] });
    if (dimension === "date" && googleMode === "fractional-count") rows[0].clicks = 0.6;
    return Response.json({ rows });
  };
  assert.equal((await searchConsole.POST(searchRequest("not-admin", 7))).status, 401);
  assert.deepEqual(googleCalls, []);
  for (const [mode, reason] of [["rejected", "google_auth_failed"], ["offline", "google_auth_unavailable"]]) {
    googleMode = mode;
    googleCalls.length = 0;
    const result = await searchConsole.POST(searchRequest("fixture", 7));
    assert.equal(result.status, 502);
    assert.deepEqual(await result.json(), { status: "error", reason });
    assert.deepEqual(googleCalls, ["oauth2.googleapis.com"], "Never query search data with an OAuth error as the bearer token");
  }
  for (const invalid of ["malformed", "duplicate-day", "outside-range", "invalid-day", "fractional-count"]) {
    googleMode = invalid;
    const response = await searchConsole.POST(searchRequest("fixture", 7));
    assert.equal(response.status, 502, `${invalid} must not produce misleading headline and chart totals`);
    assert.deepEqual(await response.json(), { status: "error", reason: "google_search_unavailable" });
  }
  googleMode = "ready";
  const result = await searchConsole.POST(searchRequest("fixture", 7));
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  const googleReport = await result.json();
  assert.equal(googleReport.series.length, 7);
  assert.equal(googleReport.series[0].metrics.clicks, 4);
  assert.deepEqual(googleReport.series[1].metrics,{clicks:0,impressions:0,ctr:0,position:0},"Search Console omits dates with no data; the report charts them as zero activity rather than a gap");
  assert.equal(googleReport.series.at(-1).metrics.clicks, 0);
  assert.equal(googleReport.summary.impressions, 130);
  assert.deepEqual(googleReport.coverage,{reportedDays:2,requestedDays:7});
  assert.equal(googleReport.summary.clicks, googleReport.series.reduce((sum, day) => sum + (day.metrics?.clicks ?? 0), 0), "Headline clicks reconcile with the displayed daily rows");
  assert.equal(googleReport.summary.impressions, googleReport.series.reduce((sum, day) => sum + (day.metrics?.impressions ?? 0), 0), "Headline impressions reconcile with the displayed daily rows");
  googleMode = "empty";
  const emptyReport = await (await searchConsole.POST(searchRequest("fixture", 7))).json();
  assert.deepEqual(emptyReport.summary,{clicks:0,impressions:0,ctr:0,position:0},"A successful empty Search Console response is a zero-activity report, not an unavailable report");
  assert.deepEqual(emptyReport.coverage,{reportedDays:0,requestedDays:7});
  assert(emptyReport.series.every(day=>day.metrics?.clicks===0&&day.metrics?.impressions===0),"An empty response fills every finalized date with zero activity");
  googleMode = "zero";
  const zeroReport = await (await searchConsole.POST(searchRequest("fixture", 7))).json();
  assert.deepEqual(zeroReport.coverage,{reportedDays:1,requestedDays:7});
  assert.equal(zeroReport.summary.clicks,0);
  googleMode = "ready";

  const report = {
    authorized: true, purchases: 7, purchasesPartial: true, eventsPartial: true,
    pageViews: 30, listingOpens: 13, searchCount: 5, searchOutcomes: {completed:2,noResults:1}, filteredNoResults:1, filteredSearches:[["sony fx3",1]], uniqueVisitors: 20, cartAdds: 19, gaffer: 0, noResults: 4, checkouts: 18, interest: 0,
    top: [], topOpened: [{listingId:"listing-1",title:"Sony FX3 camera",opens:8,adds:3,browserActivity:{opened:5,addedAfterOpen:2},marketingOnly:false,heroImage:null,imageSources:[]}], searches: [["unlisted mount",2],["large dolly",2]], misses: [["unlisted mount",2],["large dolly",2]], pages: [], terms: [], tags: [],
    series: [
      {date:"2026-10-25",visitors:0,clicks:0,adds:0,coverage:"unavailable"},
      {date:"2026-10-26",visitors:3,clicks:4,adds:2,coverage:"partial"},
      {date:"2026-10-27",visitors:0,clicks:0,adds:0,coverage:"complete"},
      {date:"2026-10-28",visitors:5,clicks:3,adds:2,coverage:"complete"},
    ],
    membership: { active: 0, new: 0, scheduledCancellations: 0, tiers: [] },
    journey: {
      unavailable: [], replacements: [], exitStages: [], checkoutSessions: 25, paymentHandoffs: 15, recoveredPayments: 2, recentBeforePayment: 1, inactiveBeforePayment: 7,
      observedAttempts: { checkoutSessions: 15, paymentHandoffs: 9, recoveredPayments: 2, recentBeforePayment: 1, inactiveBeforePayment: 3, exitStages: [["Checkout opened",2],["Payment could not start",1]], stageReach: [["Checkout opened",15],["Details & agreements complete",11],["Payment requested",8]] },
      paymentFriction: { affected: 4, reachedPayment: 2, recent: 1, inactive: 1 },
      legacySessions: { checkoutSessions: 10, paymentHandoffs: 6, recoveredPayments: 0, recentBeforePayment: 0, inactiveBeforePayment: 4, exitStages: [["Checkout opened",4]], stageReach: [["Checkout opened",10],["Details & agreements complete",6],["Payment requested",4]] },
    },
  };
  const populatedActivityReport = {
    ...report,
    terms: [["sony fx3", 4]],
    tags: [["camera", 3]],
    pages: [["/gear/sony-fx3-camera", 6]],
  };
  const completeActivityReport = {...report, eventsPartial:false};
  const revenueReport = {
    authorized:true, receiptsAvailable:true, receiptUnavailableReason:undefined, unassignedVerifiedReceiptCount:2,
    verifiedCashTotalPence:62345, verifiedCreditTotalPence:7500,
    months:Array.from({length:6},(_,index)=>({at:index,cashPence:index===2?12345:0,creditPence:index===2?2500:0,rentalPence:0,verifiedReceiptCount:0,receiptIssueCount:0})),
  };
  const unavailableRevenueReport = {...revenueReport,receiptsAvailable:false,receiptUnavailableReason:"Payment records need reconciliation."};
  const mocks = {
    "convex/react": `export const usePaginatedQuery = () => ({status:"Exhausted",results:location.search.includes("receipts-unavailable=1") ? [{timing:null}] : [{timing:{dated:[{date:new Date().toISOString().slice(0,7)+"-01",receivedPence:12345,refundedPence:0,count:1}],undated:{receivedPence:0,refundedPence:0,count:0}},creditAttribution:{date:new Date().toISOString().slice(0,7)+"-01",pence:2500},bookingAttribution:{date:new Date().toISOString().slice(0,7)+"-01",cashPence:12345,creditPence:2500}}],loadMore:()=>{}}); export const useQuery = reference => reference === "insights" ? (location.search.includes("activity=populated") ? ${JSON.stringify(populatedActivityReport)} : location.search.includes("activity=complete") ? ${JSON.stringify(completeActivityReport)} : ${JSON.stringify(report)}) : reference === "dashboardPanels" ? (location.search.includes("receipts-unavailable=1") ? ${JSON.stringify(unavailableRevenueReport)} : ${JSON.stringify(revenueReport)}) : undefined;`,
    "@cvx/_generated/api": 'export const api = {analytics:{insights:"insights",cartDemand:"cartDemand",dashboardPanels:"dashboardPanels",verifiedCashPage:"verifiedCashPage"}};',
  };
  const bundle = await esbuild.build({
    stdin: {
      contents: `
        import React from "react";
        import {createRoot} from "react-dom/client";
        import {AdminInsights} from "./src/components/admin/AdminInsights";
        import {claimCheckoutAnalyticsAttempt} from "./src/lib/checkoutAnalyticsAttempt";
        if (location.pathname === "/checkout-attempt-browser") {
          const openerId = window.opener?.checkoutAttemptId;
          const cloned = !!openerId && Object.values(sessionStorage).some(value => value.includes(openerId));
          const attempt = claimCheckoutAnalyticsAttempt(sessionStorage, "guest", navigator.locks);
          window.addEventListener("pagehide", attempt.release);
          void attempt.id.then(id => {
            window.checkoutAttemptId = id;
            if (window.opener) window.opener.postMessage({ id, cloned }, location.origin);
          });
        } else {
          createRoot(document.getElementById("root")).render(<AdminInsights token="fixture" onInventory={()=>{}}/>);
        }
      `,
      resolveDir: root, loader: "tsx",
    },
    bundle: true, jsx: "automatic", platform: "browser", outdir: "/unused", write: false,
    plugins: [{ name:"fixture", setup(build) {
      build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api)$/}, args => ({path:args.path, namespace:"fixture"}));
      build.onLoad({filter:/.*/, namespace:"fixture"}, args => ({contents:mocks[args.path]}));
    }}],
  });
  const files = Object.fromEntries(bundle.outputFiles.map(file => ["/" + path.basename(file.path), file.text]));
  const script = Object.keys(files).find(file => file.endsWith(".js"));
  const css = Object.keys(files).find(file => file.endsWith(".css"));
  const server = http.createServer(async (request, response) => {
    if (request.url === "/site-fonts.css") {
      response.setHeader("Content-Type", "text/css");
      return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css")));
    }
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(request.url)) {
      response.setHeader("Content-Type", "font/woff2");
      return response.end(fs.readFileSync(path.join(root, "public", request.url)));
    }
    if (files[request.url]) {
      response.setHeader("Content-Type", request.url === script ? "text/javascript" : "text/css");
      return response.end(files[request.url]);
    }
    if (request.url === "/api/admin/search-console") {
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const { token, days } = JSON.parse(Buffer.concat(chunks).toString());
        const result = await searchConsole.POST(searchRequest(token, days));
        response.writeHead(result.status, Object.fromEntries(result.headers));
        return response.end(await result.text());
      } catch {
        response.writeHead(500);
        return response.end();
      }
    }
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>DB Cinema Rentals Insights</title><style>:root{--font-inter:Inter}body{margin:0;background:#111515;font-family:Inter,sans-serif}*{box-sizing:border-box}</style><link rel="stylesheet" href="/site-fonts.css"><link rel="stylesheet" href="${css}"><div id="root"></div><script>
      URL.createObjectURL = blob => { window.exportedCsv = blob.text(); return "blob:fixture"; };
      HTMLAnchorElement.prototype.click = function () { window.exportFilename = this.download; };
    </script><script src="${script}"></script>`);
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(),"dbc-insights-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.CHROME_BIN || "/opt/google/chrome/chrome", extraFlags: ["--disable-popup-blocking"] })).chrome;
  let browser;
  try {
    let port;
    for (let attempt=0;attempt<80&&!port;attempt++) {
      try {port=global.__dbcLaunch0.port} catch {await wait(50)}
    }
    assert(port);
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect();
    await browser.cmd("Page.enable");
    const url = `http://127.0.0.1:${server.address().port}/admin`;
    await browser.cmd("Page.navigate",{url});
    for (let attempt=0;attempt<80&&!await browser.evaluate(`!!document.querySelector('[aria-label="Website insights"]')`);attempt++) await wait(50);
    assert(await browser.evaluate(`(async()=>{
      await document.fonts.load('14px Inter');
      const page=document.querySelector('[aria-label="Website insights"]');
      return document.title==='DB Cinema Rentals Insights'&&getComputedStyle(page).fontFamily.includes('Inter')&&getComputedStyle(page.querySelector('h1')).fontFamily.includes('Georgia')&&[...document.fonts].some(font=>font.family==='Inter'&&font.status==='loaded');
    })()`), "The exact Insights surface loads its site text and heading font roles");
    const panel = 'document.querySelector(\'[aria-label="Google Search Console performance"]\')';
    const waitForSearch = async selector => {
      for (let attempt = 0; attempt < 80; attempt++) {
        if (await browser.evaluate(`!!${panel}?.querySelector(${JSON.stringify(selector)})`)) return;
        await wait(50);
      }
      assert.fail(`Search Console did not render ${selector}`);
    };
    await waitForSearch("[data-metric]");
    assert.equal(await browser.evaluate(`${panel}.textContent.includes('Google returned daily rows for 2 of 30 dates; dates with no row are counted as zero clicks and impressions.')`),true);
    for (const width of [320,390,768,1024,1280,1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
      const demand = await browser.evaluate(`(() => {
        const section=[...document.querySelectorAll('section')].find(node=>node.querySelector('h2')?.textContent==='Unmet demand');
        const figure=section?.querySelector('[class*="demandSummary"]'), rect=figure?.getBoundingClientRect();
        return {total:figure?.querySelector('strong')?.textContent,rate:section?.querySelector('[data-testid=search-outcome-rate]')?.textContent,fits:rect?.left>=0&&rect?.right<=innerWidth};
      })()`);
      assert.deepEqual(demand,{total:'4',rate:'50% of 2 searches with a recorded outcome had no visible results',fits:true});
      if (width === 320 || width === 1440) {
        await browser.evaluate(`document.getElementById('insights-search-demand').parentElement.scrollIntoView({block:'center',behavior:'instant'})`);
        fs.writeFileSync(`/tmp/dbc-insights-search-outcomes-${width}.png`,Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      }
      const state = await browser.evaluate(`(() => {
        const page=document.querySelector('[aria-label="Website insights"]');
        const paid=[...page.querySelectorAll('span')].find(label=>label.textContent==='Paid bookings').parentElement;
        const outcomes=[...page.querySelectorAll('[aria-label="Unmet demand and checkout journey"] span')].filter(label=>label.previousElementSibling?.tagName==='STRONG');
        const stages=[...page.querySelectorAll('[aria-label="Checkout progress checkpoints"] [class*="stageReachRow"]')].map(row=>[row.querySelector('span').textContent,row.querySelector('strong').textContent.replace(/\s+/g,' ').trim()]);
        const progress=document.querySelector('[aria-label="Checkout progress checkpoints"]');
        const box=paid.getBoundingClientRect();
        const click=[...page.querySelectorAll('span')].find(label=>label.textContent==='Listing opens').parentElement;
        const scope=[...page.querySelectorAll('p')].find(paragraph=>paragraph.textContent.includes('Anonymous site activity')).getBoundingClientRect();
        const notes=[...page.querySelectorAll('details')].find(disclosure=>disclosure.querySelector('summary')?.textContent==='About these numbers');
        const notesBox=notes.querySelector('summary').getBoundingClientRect();
        const receipts=document.querySelector('[aria-label="Rental payment accounting"]');
        const receiptValues=[...receipts.querySelectorAll('[class*="receiptTotals"] strong')].map(value=>value.textContent);
        const receiptBoxes=[...receipts.querySelectorAll('[class*="receiptTotals"] > div')].map(card=>card.getBoundingClientRect());
        return {route:location.pathname,paid:paid.querySelector('strong').textContent,paidNote:paid.querySelector('small').textContent,listingOpens:click.querySelector('strong').textContent,scopeFits:scope.left>=0&&scope.right<=innerWidth,notesPresent:!!notes&&!notes.open&&notesBox.left>=0&&notesBox.right<=innerWidth,notesSummary:notes?.querySelector('summary')?.textContent,notesBounds:notes&&[notesBox.left,notesBox.right,innerWidth],receiptTitle:receipts.querySelector('h2').textContent,receiptPeriod:receipts.querySelector('header>span').textContent,receiptValues,receiptCardsFit:receiptBoxes.every(box=>box.left>=0&&box.right<=innerWidth),receiptAccountingIsSeparate:receipts.textContent.includes('Account credit applied · not cash')&&receipts.textContent.includes('Refundable security is excluded')&&!receipts.textContent.includes('£623.45'),progressTitle:progress?.querySelector('h4')?.textContent,progressNote:progress?.querySelector('p')?.textContent,stages,outcomes:Object.fromEntries(outcomes.map(label=>[label.textContent,label.previousElementSibling.textContent])),
          outcomesFit:outcomes.every(label=>{const cell=label.parentElement.getBoundingClientRect();return cell.left>=0&&cell.right<=innerWidth}),
          legacy:page.textContent.includes('Earlier browser-based estimates'),warning:page.textContent.includes('count may be incomplete'),fits:box.left>=0&&box.right<=innerWidth};
      })()`);
      const {notesBounds,...stateSummary}=state;
      assert.deepEqual(stateSummary,{route:"/admin",paid:"7",paidNote:"Payment proof recorded · card or account credit",listingOpens:"13",scopeFits:true,notesPresent:true,notesSummary:"About these numbers",receiptTitle:"Paid rental receipts",receiptPeriod:"Last 6 months",receiptValues:["£123.45","£25.00"],receiptCardsFit:true,receiptAccountingIsSeparate:true,progressTitle:"Checkout progress",progressNote:"Percent of observed checkout attempts reaching each step.",stages:[["Checkout opened","15 100%"],["Details & agreements complete","11 73%"],["Payment requested","8 53%"]],outcomes:{"Checkout attempts":"15","Payment handoffs":"9","Existing payments recovered":"2","Recent without outcome":"1","Inactive before handoff":"3"},outcomesFit:true,legacy:true,warning:true,fits:true});
      assert.equal(state.notesPresent,true,`The notes disclosure must fit ${width}px: ${JSON.stringify(state.notesBounds)}`);
      const friction = await browser.evaluate(`(() => {
        const panel = document.querySelector('[aria-label="Payment start issues"]');
        const bounds = panel.getBoundingClientRect();
        const progressBounds = document.querySelector('[aria-label="Checkout progress checkpoints"]').getBoundingClientRect();
        return {
          total: panel.querySelector('header strong').textContent,
          coverage: panel.querySelector('p').textContent.includes('sampled events'),
          outcomes: Array.from(panel.querySelectorAll('dl > div'), row => [row.querySelector('dt').textContent, row.querySelector('dd').textContent]),
          fits: bounds.left >= 0 && bounds.right <= innerWidth && panel.scrollWidth <= panel.clientWidth,
          alongsideProgress: bounds.left > progressBounds.left && Math.abs(bounds.top - progressBounds.top) < 1,
        };
      })()`);
      assert.deepEqual(friction,{total:"4 of 15",coverage:true,outcomes:[["Reached payment or recovered an existing payment","2"],["Still recent without a handoff","1"],["Inactive before handoff","1"]],fits:true,alongsideProgress:width>=768});
      const emptyDemand=await browser.evaluate(`(() => {
        const panel=document.querySelector('[aria-label="Unmet demand and checkout journey"]');
        const message=[...panel.querySelectorAll('p')].find(item=>item.textContent.includes('No unavailable requests or accepted alternatives in this period.'));
        const grid=message?.parentElement;
        const box=message?.getBoundingClientRect();
        const parent=grid?.getBoundingClientRect();
        const style=message&&getComputedStyle(message);
        const gridColumns=grid&&getComputedStyle(grid).gridTemplateColumns.trim().split(/\\s+/).length;
        return {present:!!message,containsExpectedCopy:message?.textContent.includes('No unavailable requests or accepted alternatives in this period.')??false,
          contained:!!box&&!!parent&&box.left>=parent.left&&box.right<=parent.right,spansUsefulWidth:!!box&&!!parent&&box.width/parent.width>=(innerWidth<1100?.9:.4),
          gridColumns,compactStatus:!!style&&style.display==='flex'&&box.height<=60&&parseFloat(style.minHeight)===0&&style.borderLeftWidth==='0px'};
      })()`);
      assert.deepEqual(emptyDemand,{present:true,containsExpectedCopy:true,contained:true,spansUsefulWidth:true,gridColumns:1,compactStatus:true},`Empty demand is a compact status below the full-width checkout metrics at ${width}px`);
      const notesOpen=await browser.evaluate(`(() => {
        const disclosure=[...document.querySelectorAll('details')].find(item=>item.querySelector('summary')?.textContent==='About these numbers');
        disclosure.open=true;
        const body=disclosure.querySelector('p').getBoundingClientRect();
        const result={open:disclosure.open,left:body.left>=0,right:body.right<=innerWidth,hasConsent:disclosure.textContent.includes('accepted analytics consent')};
        disclosure.open=false;
        return result;
      })()`);
      assert.deepEqual(notesOpen,{open:true,left:true,right:true,hasConsent:true},`The detailed consent and bot note opens without clipping at ${width}px`);
      const emptyActivity=await browser.evaluate(`(() => {
        const reports=document.querySelector('[aria-label="Search and page activity"]');
        const summary=reports.querySelector('summary');
        return {collapsed:!reports.open,compact:reports.getBoundingClientRect().height<80,
          summary:summary.textContent.includes('No activity this period')};
      })()`);
      assert.deepEqual(emptyActivity,{collapsed:true,compact:true,summary:true},`Empty search/page reports collapse to one compact row at ${width}px`);
      const expandedEmpty=await browser.evaluate(`(() => {
        const reports=document.querySelector('[aria-label="Search and page activity"]');
        reports.open=true;
        const result={message:reports.textContent.includes('Search terms, category picks and identifiable page visits will appear here'),reports:reports.querySelectorAll('section').length};
        reports.open=false;
        return result;
      })()`);
      assert.deepEqual(expandedEmpty,{message:true,reports:0},`The empty summary expands to one clear explanation at ${width}px`);
      await browser.evaluate(`(() => {
        const group=document.querySelector('[aria-label="Equipment activity"]');
        const button=[...group.querySelectorAll('button')].find(candidate=>candidate.textContent.trim()==='Opened');
        button.click();
      })()`);
      for (let attempt=0;attempt<30&&!await browser.evaluate(`!![...document.querySelectorAll('h2')].find(heading=>heading.textContent==='Most opened listings')`);attempt++) await wait(20);
      const equipmentViewAfter = await browser.evaluate(`(() => {
        const group=document.querySelector('[aria-label="Equipment activity"]');
        const panel=group.closest('section');
        const button=[...panel.querySelectorAll('button')].find(candidate=>candidate.textContent.trim()==='Opened');
        return {heading:panel.querySelector('h2').textContent,opens:panel.querySelector('article strong')?.textContent,
          adds:panel.querySelector('[data-testid="equipment-related-count"]')?.textContent, hasMore:[...panel.querySelectorAll('button')].some(control=>control.textContent.includes('Show more equipment')),selected:button.getAttribute('aria-pressed'),fits:panel.getBoundingClientRect().right<=innerWidth};
      })()`);
      assert.deepEqual(equipmentViewAfter,{heading:"Most opened listings",opens:"8",adds:"3 basket adds",hasMore:false,selected:"true",fits:true},"The opened-listings view switches to real recorded listing clicks and fits both viewports");
      assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="equipment-browser-sequence"]')`),false,"A partially sampled report hides the browser sequence");
      const trend = await browser.evaluate(`(() => {
        const panel=${panel};
        const [clicks,impressions]=panel.querySelectorAll('[data-metric]');
        const first=clicks.getBoundingClientRect(), second=impressions.getBoundingClientRect();
        return {fits:first.left>=0 && second.right<=innerWidth, stacked:second.top>first.top,
          missing:clicks.querySelectorAll('[data-missing]').length, counts:panel.textContent.includes('Peak 120'),
          distinct:panel.textContent.includes('Crawler request counts are not connected to this panel')};
      })()`);
      assert.deepEqual(trend, { fits: true, stacked: width < 600, missing: 0, counts: true, distinct: true }, "Dates omitted by Search Console are zero-activity days, not display gaps");
      const traffic = await browser.evaluate(`(() => {
        const chart=document.querySelector('[aria-label="Daily opted-in browsing and cart activity"]');
        const rows=[...chart.querySelectorAll('tbody tr')].map(row=>[...row.cells].map(cell=>cell.textContent));
        return {fits:chart.getBoundingClientRect().right<=innerWidth, rows, plot:[...chart.querySelectorAll('svg path')].map(path=>path.getAttribute('d')),
          ticks:[...chart.querySelectorAll('svg text[y="178"]')].map(tick=>[tick.textContent.trim(),Math.round(Number(tick.getAttribute('x')))])};
      })()`);
      assert.equal(traffic.fits,true);
      assert.deepEqual(traffic.rows,[
        ["2026-10-25","No daily data"],["2026-10-26","Partial day"],["2026-10-27","0","0","0"],["2026-10-28","5","3","2"],
      ]);
      assert.equal(traffic.plot.length,3);
      assert(traffic.plot.every(path=>/^M376\.\d+ 155 L550 /.test(path)),"All activity trend lines start at the actual measured zero, after the omitted days");
      assert.deepEqual(traffic.ticks,[["25 Oct",30],["26 Oct",203],["28 Oct",550]],"Date labels use the same positions as the daily observations");
      if (process.env.DBC_INSIGHTS_EVIDENCE) {
        await browser.evaluate(`document.querySelector('[aria-label="Rental payment accounting"]').scrollIntoView()`);
        const receipts = await browser.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(process.env.DBC_INSIGHTS_EVIDENCE, `dbc-revenue-accounting-${width}.png`), Buffer.from(receipts.data,"base64"));
        await browser.evaluate(`document.querySelector('[aria-label="Equipment activity"]').closest('section').scrollIntoView()`);
        const listingActivity = await browser.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(process.env.DBC_INSIGHTS_EVIDENCE, `dbc-listing-clicks-${width}.png`), Buffer.from(listingActivity.data,"base64"));
        await browser.evaluate(`(() => {
          const traffic=document.querySelector('[aria-label="Daily opted-in browsing and cart activity"]');
          traffic.querySelector('details').open=true;
          traffic.scrollIntoView();
        })()`);
        const daily = await browser.cmd("Page.captureScreenshot", { format:"png" });
        fs.writeFileSync(path.join(process.env.DBC_INSIGHTS_EVIDENCE, `dbc-first-party-coverage-${width}.png`), Buffer.from(daily.data,"base64"));
        await browser.evaluate(`${panel}.scrollIntoView()`);
        const { data } = await browser.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(process.env.DBC_INSIGHTS_EVIDENCE, `dbc-search-console-${width}.png`), Buffer.from(data, "base64"));
        await browser.evaluate(`(() => {
          const checkout = document.querySelector('[aria-label="Unmet demand and checkout journey"]');
          const legacy = checkout.querySelector('details');
          legacy.open = true;
          (innerWidth < 600 ? legacy.closest('section') : checkout).scrollIntoView();
        })()`);
        const checkout = await browser.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(process.env.DBC_INSIGHTS_EVIDENCE, `dbc-checkout-analytics-${width}.png`), Buffer.from(checkout.data, "base64"));
      }
    }
    await browser.evaluate(`${panel}.querySelector('summary').focus()`);
    await browser.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await browser.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    assert.deepEqual(await browser.evaluate(`(() => {
      const details=${panel}.querySelector('details');
      const rows=details.querySelectorAll('tbody tr');
      return {open:details.open, days:rows.length, missing:rows[1].lastElementChild.textContent,
        zero:rows[rows.length-1].querySelector('td').textContent};
    })()`), { open: true, days: 30, missing: "0", zero: "0" });
    await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Export report')).click()`);
    const csv = await browser.evaluate("window.exportedCsv");
    const activity = await browser.evaluate(`[...document.querySelectorAll('section')].find(section=>section.querySelector('h2')?.textContent==='Gaffer & website activity')?.textContent??''`);
    assert.match(activity,/18\s*Payment requests/i);
    assert.doesNotMatch(activity,/checkout starts/i);
    assert.match(csv, /"Summary","Payment requests \(events\)","18",""/);
    assert.match(csv, /"Summary","Paid bookings","7",""/);
    assert.match(csv, /"Summary","Listing opens","13",""/);
    assert.doesNotMatch(csv, /"Listing open to basket"/, "The partial traffic export also omits browser sequences");
    assert.match(csv, /"Recorded search outcomes","Completed searches","2",""/);
    assert.match(csv, /"Recorded search outcomes","Searches with no results","1",""/);
    assert.match(csv, /"Recorded search outcomes","Hidden by filters","1",""/);
    assert.match(csv, /"Recorded search outcomes","No catalogue matches","0",""/);
    assert.match(csv, /"Searches hidden by filters","sony fx3","1",""/);
    assert.equal(await browser.evaluate(`document.querySelector('#insights-search-demand').parentElement.querySelector('summary')?.textContent`),"Searches hidden by filters");
    assert.deepEqual(await browser.evaluate(`[...document.querySelector('[aria-label="Recorded search outcomes"]').querySelectorAll('dl > div')].map(row=>[row.querySelector('dt').textContent,row.querySelector('dd').textContent])`), [['Visible matches','1'],['No catalogue matches','0'],['Hidden by filters','1']]);
    assert.match(csv, /"Coverage","Paid bookings","Partial: latest 10,000 payment records only",""/);
    assert.match(csv, /"Coverage","Visitor identification","Only browsers accepting analytics consent; anonymous IDs, not people; known automation excluded",""/);
    assert.match(csv, /"Daily coverage","2026-10-25","No daily data",""/);
    assert.match(csv, /"Daily coverage","2026-10-26","Partial day",""/);
    assert.match(csv, /"Daily opted-in browsers","2026-10-27","0",""/);
    assert.match(csv, /"Daily listing opens","2026-10-27","0",""/);
    assert.doesNotMatch(csv, /"Daily opted-in browsers","2026-10-2[56]"/);
    assert.match(csv, /"Checkout attempts","Payment handoffs","9",""/);
    assert.match(csv, /"Checkout attempts","Reached: Details & agreements complete","11",""/);
    assert.match(csv, /"Checkout attempts","Existing payments recovered","2",""/);
    assert.match(csv, /"Checkout attempts","Recent without outcome","1",""/);
    assert.match(csv, /"Payment start issues","Attempts affected","4",""/);
    assert.match(csv, /"Payment start issues","Reached payment or recovered an existing payment","2",""/);
    assert.match(csv, /"Earlier browser-based checkout estimates","Payment handoffs","6",""/);
    assert.doesNotMatch(csv, /"Summary","Paid bookings","9",""/);
    assert.equal(await browser.evaluate("window.exportFilename"),"db-cinema-insights-30days.csv");
    googleMode = "empty";
    await browser.evaluate(`${panel}.querySelector('button').click()`);
    for (let attempt = 0; attempt < 80 && !await browser.evaluate(`${panel}.textContent.includes('Google returned daily rows for 0 of 30 dates')`); attempt++) await wait(50);
    assert.equal(await browser.evaluate(`${panel}.textContent.includes('Google returned daily rows for 0 of 30 dates; dates with no row are counted as zero clicks and impressions.')`), true);
    assert.equal(await browser.evaluate(`!!${panel}.querySelector('[data-metric]')`), true);
    assert.equal(await browser.evaluate(`${panel}.textContent.includes('Headline totals are unavailable')`),false);
    assert.deepEqual(await browser.evaluate(`[...${panel}.querySelectorAll('strong')].slice(0,4).map(node=>node.textContent)`),['0','0','0%','—']);
    googleMode = "zero";
    await browser.evaluate(`${panel}.querySelector('button').click()`);
    for (let attempt = 0; attempt < 80 && !await browser.evaluate(`${panel}.textContent.includes('Google returned daily rows for 1 of 30 dates')`); attempt++) await wait(50);
    assert.equal(await browser.evaluate(`${panel}.textContent.includes('Google returned daily rows for 1 of 30 dates')`),true);
    assert.equal(await browser.evaluate(`${panel}.querySelector('strong').textContent`),'0','An explicitly reported zero remains zero');
    await browser.cmd("Page.navigate", { url: new URL("/admin?receipts-unavailable=1", url).href });
    for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('[aria-label="Rental payment accounting"]')`); attempt++) await wait(50);
    assert.deepEqual(await browser.evaluate(`(() => {
      const panel=document.querySelector('[aria-label="Rental payment accounting"]');
      return {message:panel.textContent.includes('Cash totals need reconciliation'),amounts:[...panel.querySelectorAll('[class*="receiptTotals"] strong')].map(node=>node.textContent)};
    })()`),{message:true,amounts:['—','—']},"Incomplete receipt records show a reconciliation status instead of partial money figures");
    for (const width of [320, 1280]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await browser.cmd("Page.navigate", { url: new URL("/admin?activity=complete", url).href });
      const equipmentGroup = `document.querySelector('[aria-label="Equipment activity"]')`;
      for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!${equipmentGroup}`); attempt++) await wait(50);
      await browser.evaluate(`[...${equipmentGroup}.querySelectorAll('button')].find(button=>button.textContent.trim()==='Opened').click()`);
      const sequence = `document.querySelector('[data-testid="equipment-browser-sequence"]')`;
      for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!${sequence}`); attempt++) await wait(50);
      assert.deepEqual(await browser.evaluate(`({text:${sequence}?.textContent,fits:${sequence}?.getBoundingClientRect().right<=innerWidth})`),
        {text:"2 of 5 browsers added after opening",fits:true}, `The observed browser sequence fits the listing row at ${width}px`);
      await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Export report')).click()`);
      assert.match(await browser.evaluate("window.exportedCsv"), /"Listing open to basket","Sony FX3 camera","2","5 browsers opened"/);
      if (process.env.DBC_INSIGHTS_EVIDENCE) {
        await browser.evaluate(`${equipmentGroup}.closest('section').scrollIntoView()`);
        const screenshot = await browser.cmd("Page.captureScreenshot", {format:"png"});
        fs.writeFileSync(path.join(process.env.DBC_INSIGHTS_EVIDENCE,`dbc-listing-browser-sequence-${width}.png`),Buffer.from(screenshot.data,"base64"));
      }
    }
    await browser.cmd("Page.navigate", { url: new URL("/checkout-attempt-browser", url).href });
    const awaitValue = async expression => {
      for (let attempt = 0; attempt < 80; attempt++) {
        const value = await browser.evaluate(expression);
        if (value) return value;
        await wait(50);
      }
      assert.fail(`Checkout-attempt browser did not produce ${expression}`);
    };
    const attemptId = await awaitValue("window.checkoutAttemptId");
    const loaded = await browser.evaluate("performance.timeOrigin");
    assert.match(attemptId, /^checkout-attempt:/);
    await browser.evaluate(`(() => {
      addEventListener("message", event => { if (event.origin === location.origin) window.childAttempt = event.data; }, {once:true});
      window.checkoutChild = open("/checkout-attempt-browser");
    })()`);
    const childAttempt = await awaitValue("window.childAttempt");
    assert.equal(childAttempt.cloned, true, "Opening a second same-origin window copied the first tab's session storage");
    assert.notEqual(childAttempt.id, attemptId, "A copied store cannot steal the live tab's attempt ID");
    await browser.evaluate("window.checkoutChild.close()");
    await browser.cmd("Page.reload");
    await awaitValue(`performance.timeOrigin !== ${loaded} && window.checkoutAttemptId`);
    assert.equal(await browser.evaluate("window.checkoutAttemptId"), attemptId, "Reload kept the original tab's attempt");
    const populatedUrl = new URL("/admin?activity=populated", url).href;
    for (const width of [320, 768, 1280, 1440]) {
      await browser.cmd("Page.navigate", { url: populatedUrl });
      for (let attempt = 0; attempt < 80 && !await browser.evaluate(`document.querySelector('[aria-label="Search and page activity"]')?.querySelectorAll('section').length === 3`); attempt++) await wait(50);
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      const populatedActivity = await browser.evaluate(`(() => {
        const reports=document.querySelector('[aria-label="Search and page activity"]');
        const cards=[...reports.querySelectorAll('section')];
        return {open:reports.open,summary:reports.querySelector('summary').textContent.trim(),titles:cards.map(card=>card.querySelector('h2').textContent),
          content:cards.map(card=>card.querySelector('ol')?.textContent.replace(/\\s+/g,' ').trim()),fits:reports.getBoundingClientRect().right<=innerWidth};
      })()`);
      assert.deepEqual(populatedActivity,{open:true,summary:"Search & page activity3 reports",titles:["Search terms","Category tags","Pages by unique browsers"],
        content:["1sony fx34","1camera3","1/gear/sony-fx3-camera6"],fits:true},`Populated search/page reports expand and retain all three rankings at ${width}px`);
      if (process.env.DBC_INSIGHTS_EVIDENCE) {
        await browser.evaluate(`document.querySelector('[aria-label="Search and page activity"]').scrollIntoView()`);
        const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(process.env.DBC_INSIGHTS_EVIDENCE, `dbc-search-page-activity-${width}.png`), Buffer.from(screenshot.data,"base64"));
      }
    }
  } finally {
    browser?.close();
    if (chrome.exitCode===null) {
      const exited = new Promise(resolve=>chrome.once("exit",resolve));
      chrome.kill();
      await exited;
    }
    server.close();
    global.fetch = nativeFetch;
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:20,retryDelay:100});
  }
  console.log("PASS verified cash/credit receipts and dated-only totals, paid bookings and CSV coverage, admin-only Search Console, authentication failures, distinct search and crawler figures, zero/missing days, daily chart and keyboard table, responsive search/page activity at 320/390/768/1024/1280/1440px, cloned checkout tabs and same-tab reload.");
})().catch(error=>{console.error(error);process.exitCode=1;});
