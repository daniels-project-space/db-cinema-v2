const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");
const tailwindcss = require("@tailwindcss/postcss");

const root = path.resolve(__dirname, "..");
const browserHelper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", `${browserHelper.slice(0, browserHelper.indexOf("const { ConvexHttpClient }"))};return connect;`)(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-admin-calendar-layout-"));
  let server;
  let chrome;
  let client;
  try {
    const entry = `
      import React, {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {OperationsCalendar} from './src/components/admin/OperationsCalendar';
      import {AdminRentalCalendar} from './src/components/management/AdminRentalCalendar';
      const current = new Date();
      const year = current.getUTCFullYear();
      const month = current.getUTCMonth();
      const first = Date.UTC(year, month, 1);
      const last = Date.UTC(year, month + 1, 0);
      const rentals = Array.from({length: 16}, (_, i) => ({
        _id: 'booking-' + i,
        status: i % 4 === 0 ? 'pending_verification' : i % 3 === 0 ? 'active' : 'confirmed',
        customerName: 'Customer with a deliberately long name ' + i,
        calendarLines: i === 0 ? [
          {listingId:'sony-fx3',title:'Sony FX3 camera',start:first,end:last,qty:1},
          {listingId:'sony-fx3',title:'Sony FX3 duplicate row',heroImage:'/fx3.svg',start:first,end:last,qty:1},
          {listingId:'sony-2470',title:'Sony 24–70mm lens',heroImage:'/lens.svg',start:first,end:last,qty:1},
          {listingId:'sony-fx3',title:'Sony FX3 camera second period',heroImage:'/fx3.svg',start:first,end:first+86400000,qty:1},
          {listingId:'tripod',title:'Tripod for the second half',heroImage:'/lens.svg',start:last-3*86400000,end:last,qty:1},
        ] : [{listingId:'sony-fx3',title:'Sony FX3 camera and 24–70mm lens kit',heroImage:'/fx3.svg',start:first + (i % 7) * 86400000,end:last - (i % 5) * 86400000,qty:1}]
      }));
      rentals.push(...['pending_payment','pending_verification'].map(status=>({
        _id:'stock-review-'+status, status, stockReviewPending:true, customerName:'Stock review fixture',
        calendarLines:[{listingId:'fixture-stock',title:'Camera awaiting stock review',start:last,end:last,qty:1}],
      })));
      rentals.push({
        _id:'clipped-periods',status:'confirmed',customerName:'Split period fixture',
        calendarLines:[
          {title:'Camera before month',start:first-86400000,end:first+8*86400000,qty:1},
          {title:'Lens in new month',start:first,end:first+8*86400000,qty:1},
        ],
      });
      const root=createRoot(document.getElementById('root'));
      function CalendarFixture() {
        const [openedMonth,setOpenedMonth]=useState(null);
        const [expanded,setExpanded]=useState(false);
        const openCalendar=(month)=>{setOpenedMonth(month);setExpanded(true)};
        return <main className="fixture-root">{location.search.includes('history')?<><p id="adjacent-calendar-control">Rental dashboard</p><AdminRentalCalendar token="fixture-admin" onOpenRental={id=>window.calendarOpenedRental=id}/></>:<>
          <OperationsCalendar rentals={rentals} onRental={()=>{}} onCalendar={openCalendar}/>
          {expanded && <section aria-label="Detailed rental calendar"><button onClick={()=>setExpanded(false)}>Close details</button><AdminRentalCalendar token="fixture-admin" initialMonth={openedMonth} onOpenRental={id=>window.calendarOpenedRental=id}/></section>}
        </>}</main>;
      }
      window.renderCalendarFixture=()=>root.render(<CalendarFixture/>);
      window.renderCalendarFixture();
    `;
    const moduleCss = [];
    await esbuild.build({
      stdin: { contents: entry, resolveDir: root, loader: "tsx" },
      outfile: path.join(directory, "fixture.js"), bundle: true, platform: "browser", format: "iife", jsx: "automatic",
      tsconfig: path.join(root, "tsconfig.json"),
      define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
      plugins: [{ name: "admin-calendar-fixture", setup(build) {
        build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api)$/},args=>({path:args.path,namespace:'calendar-query-fixture'}));
        build.onLoad({filter:/.*/,namespace:'calendar-query-fixture'},args=>({loader:'js',contents:args.path==='convex/react'?
          `export const usePaginatedQuery=()=>{if(window.calendarHistoryFails)throw Error('fixture history offline');return {status:'Exhausted',results:window.calendarHistoryRows??[],loadMore(){}}};`:
          `export const api={bookings:{adminCalendarPage:'adminCalendarPage'}};`}));
        build.onResolve({ filter: /\.module\.css$/ }, args => ({ path: path.resolve(path.dirname(args.importer), args.path), namespace: "fixture-css" }));
        build.onLoad({ filter: /.*/, namespace: "fixture-css" }, args => {
          const css = fs.readFileSync(args.path, "utf8"); moduleCss.push(css);
          const names = [...new Set([...css.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)].map(match => match[1]))];
          return { loader: "js", contents: `export default ${JSON.stringify(Object.fromEntries(names.map(name => [name, name])))};` };
        });
      } }],
    });
    const globalsPath = path.join(root,"src/app/globals.css");
    const globalCss = (await postcss([tailwindcss()]).process(fs.readFileSync(globalsPath,"utf8"),{from:globalsPath})).css;
    const css = `${globalCss}\n${moduleCss.join("\n")}\n*{box-sizing:border-box}body{margin:0;background:#111;color:#eee;font:14px Arial,sans-serif}.fixture-root{max-width:1440px;margin:auto;padding:12px}`;
    server = http.createServer((request, response) => {
      if (request.url === "/fixture.js") { response.setHeader("content-type", "text/javascript"); return response.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
      if (request.url === "/fixture.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
      if (request.url === "/fx3.svg" || request.url === "/lens.svg") { response.setHeader("content-type", "image/svg+xml"); return response.end('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#b88b55"/></svg>'); }
      response.setHeader("content-type", "text/html");
      response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body><div id="root"></div><script src="/fixture.js"></script>');
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const profile = path.join(directory, "chrome");
    chrome = spawn(process.env.DBC_CHROME_PATH || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) { try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { await wait(100); } }
    assert(port, "Temporary Chrome did not start");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable"); await client.cmd("Runtime.enable");
    const duplicatedKeys = [];
    client.on(event => {
      if (event.method !== "Runtime.consoleAPICalled") return;
      const message = event.params.args.map(arg=>arg.value ?? arg.description ?? "").join(" ");
      if (/encountered two children with the same key/i.test(message)) duplicatedKeys.push(message);
    });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    const waitFor = async expression => { for (let attempt = 0; attempt < 100; attempt++) { if (await client.evaluate(expression)) return; await wait(50); } assert.fail(`Timed out waiting for ${expression}`); };
    await waitFor(`!!document.querySelector('[aria-label="Operational rental calendar"] .monthGrid')`);

    if(process.env.DBC_ADMIN_CALENDAR_STOCK_REVIEW_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?history`});
        await waitFor("!!window.renderCalendarFixture");
        await client.evaluate(`(()=>{
          const today=new Date(),date=Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),Math.min(today.getUTCDate(),27));
          const booking={_id:"calendar-stock-fixture",status:"pending_payment",checkoutPaidAt:Date.now()-1_000,stockReviewPending:true,fulfilment:"delivery",deliveryLegs:"one_way",lineItems:[{title:"Camera kit",qty:1,start:date,end:date,pickupTime:"10:00",returnTime:"16:30"}]};
          const courier={...booking,_id:"calendar-courier-fixture",status:"confirmed",stockReviewPending:false,deliveryLegs:"round_trip",lineItems:[{title:"Lens kit",qty:1,start:date,end:date,pickupTime:"11:00",returnTime:"18:00"}]};
          const historical={...courier,_id:"calendar-returned-fixture",status:"returned",lineItems:[
            {title:"Tripod kit",qty:2,handedOver:1,start:date,end:date,pickupTime:"12:00",returnTime:"17:00"},
            {title:"Uncollected historical camera",qty:1,handedOver:0,start:date,end:date,pickupTime:"12:00",returnTime:"17:00"},
          ],returnRecord:{at:date+86400000+10*3600000,estimated:false}};
          const partial={...booking,_id:"calendar-partial-fixture",status:"active",stockReviewPending:false,fulfilment:"pickup",deliveryLegs:null,lineItems:[{title:"Partial camera",qty:2,handedOver:1,start:date,end:date,pickupTime:"13:00",returnTime:"18:30"},{title:"Uncollected lens",qty:1,handedOver:0,start:date,end:date,pickupTime:"13:00",returnTime:"18:30"}]};
          window.calendarHistoryRows=[booking,courier,historical,partial];window.renderCalendarFixture();
        })()`);
        const day='document.querySelector(\'[data-calendar-grid] button[aria-label*="4 rentals · stock review"]\')';
        await waitFor(`!!${day}`);
        await client.evaluate(`${day}.click()`);
        assert.match(await client.evaluate("document.body.innerText"),/Equipment reservation under review/);
        assert.match(await client.evaluate("document.body.innerText"),/Requested return in Trafalgar Square · Camera kit · 16:30/);
        assert.match(await client.evaluate("document.body.innerText"),/Courier collection · Lens kit · 18:00/);
        assert.match(await client.evaluate("document.body.innerText"),/Scheduled return · 1 × Tripod kit · 17:00/);
        assert.doesNotMatch(await client.evaluate("document.body.innerText"),/Scheduled return · .*Uncollected historical camera/);
        assert.match(await client.evaluate("document.body.innerText"),/Collection · 1 × Partial camera · 13:00/);
        assert.match(await client.evaluate("document.body.innerText"),/Return · 1 × Partial camera · 18:30/);
        assert.doesNotMatch(await client.evaluate("document.body.innerText"),/Return · 1 × Uncollected lens/);
        const openRentalButtons=`[...document.querySelectorAll('button')].filter(button=>button.textContent.includes('Open rental workspace'))`;
        assert.equal(await client.evaluate(`${openRentalButtons}.length`),4,"Each rental on the selected day has its own admin workspace action.");
        await client.evaluate(`${openRentalButtons}.find(button=>button.parentElement.textContent.includes('Lens kit')).click()`);
        assert.equal(await client.evaluate("window.calendarOpenedRental"),"calendar-courier-fixture","The clicked equipment details open the right rental.");
        assert.equal(await client.evaluate("document.querySelectorAll('[data-calendar-grid] button[aria-label*=\"4 rentals · stock review\"]').length"),1);
        const returnedDay='document.querySelector(\'[data-calendar-grid] button[aria-label*="1 rentals · return recorded"]\')';
        await waitFor(`!!${returnedDay}`);
        await client.evaluate(`${returnedDay}.click()`);
        assert.match(await client.evaluate("document.body.innerText"),/Actual return recorded · (?:10|11):00 London time/);
        assert.doesNotMatch(await client.evaluate("document.body.innerText"),/Scheduled return · Tripod kit/);
        assert.match(await client.evaluate("document.body.innerText"),/1 × Tripod kit/);
        assert.doesNotMatch(await client.evaluate("document.body.innerText"),/2 × Tripod kit|Uncollected historical camera/);
        await client.evaluate(`${openRentalButtons}[0].click()`);
        assert.equal(await client.evaluate("window.calendarOpenedRental"),"calendar-returned-fixture","An actual return on a separate day opens the originating rental.");
        assert.equal(await client.evaluate("document.documentElement.scrollWidth <= innerWidth"),true);
        await client.evaluate(`(() => {
          window.calendarHistoryRows=window.calendarHistoryRows.map(row=>row.returnRecord
            ? {...row,returnRecord:{...row.returnRecord,estimated:true}}
            : row);
          window.renderCalendarFixture();
        })()`);
        await waitFor(`!!${returnedDay}`);
        if (!await client.evaluate(`document.body.innerText.includes("Return recorded at estimated time")`)) {
          await client.evaluate(`${returnedDay}.click()`);
        }
        assert.match(await client.evaluate("document.body.innerText"),/Return recorded at estimated time · (?:10|11):00 London time/);
        assert.doesNotMatch(await client.evaluate("document.body.innerText"),/Actual return recorded/);
      }
      console.log("PASS admin calendar: paid stock review, courier and in-person return, original schedule, and recorded versus estimated return.");
      return;
    }
    if(process.env.DBC_ADMIN_CALENDAR_RETRY_ONLY==='1'){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:900,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?history`});
      for(let i=0;i<80&&!await client.evaluate(`!!window.renderCalendarFixture`);i++)await wait(50);
      await client.evaluate(`window.calendarHistoryFails=true;window.renderCalendarFixture()`);
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="admin-calendar-history-error"]')`);i++)await wait(50);
      assert(await client.evaluate(`!!document.querySelector('#adjacent-calendar-control') && !!document.querySelector('[data-testid="admin-calendar-history-error"]')`),'The read failure stays in the calendar.');
      assert(!await client.evaluate(`document.body.innerText.includes('0 rental records checked')`),'A failed read is not an empty calendar.');
      await client.evaluate(`window.calendarHistoryFails=false;document.querySelector('[data-testid="admin-calendar-history-error"] button').click()`);
      for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('0 rental records checked')`);i++)await wait(50);
      assert(await client.evaluate(`document.body.innerText.includes('0 rental records checked')`));
      console.log('PASS admin calendar history recovers in place after a failed page.');
      return;
    }
    const clippedPeriods = `[...document.querySelectorAll('[data-calendar-rental="clipped-periods"]')].slice(0,2)`;
    assert.deepEqual(await client.evaluate(`${clippedPeriods}.map(button=>button.title)`),[
      "Confirmed · Camera before month · Split period fixture",
      "Confirmed · Lens in new month · Split period fixture",
    ]);
    await client.evaluate(`document.querySelector('[aria-label="Previous operations month"]').click()`);
    await waitFor(`${clippedPeriods}.length!==2`);
    assert.deepEqual(await client.evaluate(`${clippedPeriods}.map(button=>button.title)`),[
      "Confirmed · Camera before month · Split period fixture",
    ], "The previous month never retains a booking period clipped to the same grid cells in the next month.");
    await client.evaluate(`document.querySelector('[aria-label="Next operations month"]').click()`);
    await waitFor(`${clippedPeriods}.length===2`);
    const observedMonths = `[document.querySelector('[aria-label="Operational rental calendar"] h2')?.textContent, document.querySelector('[data-calendar-heading] span')?.textContent]`;
    for (const width of [320, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await client.evaluate(`document.querySelector('[aria-label="Next operations month"]').click()`);
      await waitFor(`${clippedPeriods}.length===0`);
      await client.evaluate(`(() => {
        const now = new Date();
        const date = Date.UTC(now.getUTCFullYear(), now.getUTCMonth()+1, 8);
        window.calendarHistoryRows = [{_id:"rescheduled-rental", status:"confirmed", fulfilment:"pickup", lineItems:[
          {listingId:"sony-fx3",title:"Sony FX3 camera",start:date,end:date+86400000,qty:1,pickupTime:"11:30",returnTime:"16:30"}
        ]}];
        document.querySelector('.calendarLink').click();
      })()`);
      await waitFor(`!!document.querySelector('[data-calendar-heading] span')`);
      const [widgetMonth, detailedMonth] = await client.evaluate(observedMonths);
      assert.equal(detailedMonth,widgetMonth,`The detailed calendar opens at the same future month at ${width}px`);
      assert.equal(await client.evaluate('document.activeElement?.getAttribute("aria-label")'),"Rental calendar details","Opening the calendar moves keyboard focus to the detailed region");
      await client.evaluate(`[...document.querySelectorAll('[data-calendar-grid] button')].find(button=>button.getAttribute('aria-label')?.startsWith('8 ') && button.getAttribute('aria-label')?.includes('1 rentals')).click()`);
      assert.match(await client.evaluate(`document.querySelector('[aria-label="Detailed rental calendar"]').innerText`),/Collection · Sony FX3 camera · 11:30/);
      await client.evaluate(`document.querySelector('[data-calendar-heading]').scrollIntoView({block:"center"})`);
      const monthScreenshot = await client.cmd("Page.captureScreenshot",{format:"png"});
      fs.writeFileSync(`/tmp/dbc-admin-calendar-month-handoff-${width}.png`,Buffer.from(monthScreenshot.data,"base64"));
      assert.equal(await client.evaluate(`(() => {
        const calendar = document.querySelector('[aria-label="Detailed rental calendar"]');
        const heading = calendar.querySelector('[data-calendar-heading]');
        return calendar.scrollWidth <= calendar.clientWidth + 1 && heading.scrollWidth <= heading.clientWidth + 1;
      })()`),true,`The detailed calendar and month controls contain their content at ${width}px`);
      await client.evaluate(`[...document.querySelectorAll('[aria-label="Detailed rental calendar"] button')].find(button=>button.textContent.includes("Open rental workspace")).click()`);
      assert.equal(await client.evaluate('window.calendarOpenedRental'),"rescheduled-rental", "The future entry opens the approved rental");
      await client.evaluate(`document.querySelector('[aria-label="Detailed rental calendar"] button').click(); document.querySelector('[aria-label="Previous operations month"]').click()`);
      await waitFor(`${clippedPeriods}.length===2`);
    }
    const duplicateGridBars = `[...document.querySelectorAll('[data-calendar-rental="clipped-periods"]')].map(button=>({
      row:[...document.querySelectorAll('.week')].indexOf(button.closest('.week')),gridRow:button.style.gridRow,
      gridColumn:button.style.gridColumn,title:button.title,
    }))`;
    const returnedBars = await client.evaluate(duplicateGridBars);
    assert.equal(new Set(returnedBars.map(row=>JSON.stringify(row))).size,returnedBars.length,"Returning to a month does not duplicate visible period lanes.");
    assert.deepEqual(duplicatedKeys, [], "Separate rental periods must retain unique identities when clipped to the same calendar cells.");
    for (const width of [320, 390, 768, 1024, 1440]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      const layout = await client.evaluate(`(()=>{
        const calendar=document.querySelector('[aria-label="Operational rental calendar"]');
        const grid=calendar.querySelector('.monthGrid');
        const rect=element=>{const r=element.getBoundingClientRect();return{left:r.left,right:r.right,width:r.width,top:r.top,bottom:r.bottom,height:r.height}};
        const photoEvent=calendar.querySelector('.events button [data-calendar-listing="sony-fx3"]')?.closest('button');
        const rentalSegments=[...grid.querySelectorAll('[data-calendar-rental="booking-0"]')];
        return {viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,calendar:rect(calendar),grid:rect(grid),gridScrollHeight:grid.scrollHeight,gridClientHeight:grid.clientHeight,gridOverflow:getComputedStyle(grid).overflowY,eventCount:grid.querySelectorAll('.events button').length,calendarPhotoCount:photoEvent?.querySelectorAll('[data-calendar-listing]').length??0,calendarPhotoListings:[...(photoEvent?.querySelectorAll('[data-calendar-listing]')??[])].map(item=>item.getAttribute('data-calendar-listing')),calendarPhotoSources:[...(photoEvent?.querySelectorAll('[data-calendar-listing] img')??[])].map(item=>new URL(item.src).pathname),calendarQuantityBadge:photoEvent?.querySelector('[data-calendar-quantity-badge]')?.textContent??null,rentalPhotoCounts:rentalSegments.map(item=>item.querySelectorAll('[data-calendar-listing]').length),scrollHeight:document.documentElement.scrollHeight,calendarBottom:calendar.getBoundingClientRect().bottom};
      })()`);
      assert(layout.scrollWidth <= width, `No horizontal overflow at ${width}px: ${JSON.stringify(layout)}`);
      assert(layout.gridScrollHeight <= layout.gridClientHeight + 1, `Month rows are not hidden in a nested scroller at ${width}px: ${JSON.stringify(layout)}`);
      assert.notEqual(layout.gridOverflow, "auto", `Calendar avoids a second scroll area at ${width}px`);
      assert(layout.eventCount > 0, `Rental bars stay visible at ${width}px`);
      const stockStatuses=await client.evaluate(`[...document.querySelectorAll('[data-calendar-rental^="stock-review-"]')].map(button=>({
        status:button.dataset.rentalStatus,stockReview:button.dataset.stockReview,name:button.getAttribute('aria-label'),background:getComputedStyle(button).backgroundImage,
      }))`);
      assert.equal(stockStatuses.length,2);
      for (const stock of stockStatuses) {
        assert.equal(stock.stockReview,"true");
        assert.match(stock.name,/^Paid · stock review:/i,`Paid ${stock.status} stock review remains visibly unconfirmed at ${width}px`);
        assert.match(stock.background,/121, 86, 36/,`Paid ${stock.status} stock review uses the amber state at ${width}px`);
      }
      assert.equal(layout.calendarPhotoCount,2,`Different listings each retain a real calendar photo at ${width}px: ${JSON.stringify(layout)}`);
      assert.deepEqual(layout.calendarPhotoListings,['sony-fx3','sony-2470'],`Duplicate listing thumbnails collapse without hiding other equipment at ${width}px`);
      assert.deepEqual(layout.calendarPhotoSources,['/fx3.svg','/lens.svg'],`Calendar thumbnails use their catalogue image source at ${width}px`);
      assert.equal(layout.calendarQuantityBadge,'×2',`Duplicate listing quantity appears as a count badge at ${width}px`);
      assert.equal(layout.rentalPhotoCounts.reduce((sum,count)=>sum+count,0),3,`All distinct listings show exactly once, including a listing arriving later in the rental at ${width}px`);
      assert.deepEqual(await client.evaluate(`Array.from(document.querySelectorAll('[data-calendar-rental="booking-0"] [data-calendar-listing]'),tile=>tile.dataset.calendarListing).sort()`),['sony-2470','sony-fx3','tripod'],`A later item keeps its own photo while the same listing in another span is never duplicated at ${width}px`);
      if (width === 320) fs.writeFileSync("/tmp/dbc-admin-operations-calendar-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      if (width === 1440) fs.writeFileSync("/tmp/dbc-admin-operations-calendar-1440.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }
    console.log("PASS admin operations calendar: distinct booked listings display their real photos side by side once per rental, duplicate rows collapse to a ×2 badge, and 320, 390, 768, 1024, and 1440px layouts have no horizontal overflow or clipped month rows.");
  } finally {
    if (client) { client.close(); if (process.env.DBC_CDP_URL) await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`).catch(() => {}); }
    if (chrome && chrome.exitCode === null) { const finished = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await finished; }
    if (server) await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
