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
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-invoice-layout-"));
  const css = fs.readFileSync(path.join(root, "src/components/management/InvoiceLibrary.module.css"), "utf8");
  const start = Date.UTC(2026, 11, 12);
  const rentals = [
    { _id: "pending-ellafix01", at: start, status: "pending_verification", total: 240, hasPayment: true, guestEmail: "ella@example.invalid", guestName: "Ella Knott", lineItems: [{ title: "Sony FX3 camera", start, end: start + 86400000 }] },
    { _id: "confirmed-test01", at: start, status: "confirmed", total: 180, hasPayment: true, guestEmail: "renter@example.invalid", guestName: "Alex Renter", lineItems: [{ title: "Sony FX3 camera", start, end: start + 86400000 }] },
  ];
  const detail = {
    number: "DBC-TEST0001", issuedAt: start, status: "confirmed", customerName: "Alex Renter", email: "renter@example.invalid", customerPhone: "+44 (0)20 7946 0958", billingAddress: "Synthetic renter billing address · 14 Example Street, London E1 1AA",
    lineItems: [{ title: "Sony FX3 camera", qty: 1, start, end: start + 86400000, lineTotal: 180 }], equipmentImages: [],
    subtotal: 180, discount: 0, creditApplied: 0, membershipCreditApplied: 0, deliveryFee: 0, total: 180, rentalRefunded: 0,
    depositAmount: 50, depositRefundAmount: 50, depositHoldAmount: 0, depositHoldStatus: "not_applicable",
  };
  const additionSummary = { bookingId: "confirmed-test01", additionId: "rental_additions-supp0001", number: "DBC-ADD-SUPP0001", issuedAt: start, title: "Sony 24–70mm lens", qty: 2, start, end: start + 86400000, rentalAmountPence: 7000, cardPaidPence: 5000, totalDuePence: 7000 };
  const additionInvoice = { ...additionSummary, originalInvoiceNumber: "DBC-TEST0001", currency: "GBP", customerName: "Alex Renter", customerEmail: "renter@example.invalid", billingAddress: "Synthetic renter billing address", undiscountedRentalAmountPence: 8000, discountPence: 1000, accountCreditAppliedPence: 2000, rentalPaidByCardPence: 5000, securityChargePence: 0, securityAuthorizationPence: 50_00, securityAuthorizationStatus: "held", membershipFeePence: 0, paymentIntentId: "pi_addition_fixture", sessionId: "cs_addition_fixture" };
  const extensionSummary = { bookingId: "confirmed-test01", extensionId: "booking_change_requests-ext0001", number: "DBC-EXT-EXT0001", issuedAt: start + 3600000, totalDuePence: 2500, lines: [{ title: "Extension · Sony FX3 camera", qty: 1, start: start + 86400000, end: start + 2 * 86400000, amountPence: 2500 }] };
  const extensionInvoice = { ...extensionSummary, originalInvoiceNumber: "DBC-TEST0001", currency: "GBP", customerName: "Alex Renter", customerEmail: "renter@example.invalid", billingAddress: "Synthetic renter billing address", cardPaidPence: 1500, accountCreditAppliedPence: 1000, securityAuthorizationPence: 5000, securityAuthorizationStatus: "held", paymentIntentId: "pi_extension_fixture", sessionId: "cs_extension_fixture" };
  const entry = `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {InvoiceLibrary} from './src/components/management/InvoiceLibrary';
    import {AdminInvoiceLibrary} from './src/components/management/AdminInvoiceLibrary';
    window.__fixture={rentals:${JSON.stringify(rentals)},detail:${JSON.stringify(detail)},additionSummary:${JSON.stringify(additionSummary)},additionInvoice:${JSON.stringify(additionInvoice)},extensionSummary:${JSON.stringify(extensionSummary)},extensionInvoice:${JSON.stringify(extensionInvoice)}};
    window.__fetches=[];
    const schedule=window.setTimeout;
    window.setTimeout=(run,delay,...args)=>schedule(run,delay===20000&&window.__acceleratePdfTimeout?150:delay,...args);
    window.fetch=async(url,options={})=>{window.__fetches.push({url:String(url),authorization:options.headers?.Authorization||null});if(window.__failInvoicePdf){window.__failInvoicePdf=false;throw Error('Private synthetic file path on provider');}if(window.__delayInvoicePdf)await new Promise(resolve=>window.__releaseInvoicePdf=resolve);return new Response(new Blob(['%PDF-1.7 synthetic invoice']),{status:200,headers:{'content-type':'application/pdf'}})};
    const compact=new URLSearchParams(location.search).get('layout')==='compact';
    const role=new URLSearchParams(location.search).get('role')||'admin';
    const host=document.getElementById('host');
    if(compact){host.style.width='360px';host.style.maxWidth='calc(100vw - 24px)';}
    const root=createRoot(document.getElementById('root'));
    window.renderInvoiceFixture=()=>root.render(new URLSearchParams(location.search).has('paginated')?<><p id="adjacent-control">Customer controls</p><AdminInvoiceLibrary token="fixture-admin" accountId="fixture-account"/></>:<InvoiceLibrary token={role==='admin'?'fixture-admin':'fixture-renter'} admin={role==='admin'} compact={compact} rentals={window.__fixture.rentals}/>);window.renderInvoiceFixture();
  `;
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false,
    platform: "browser", format: "iife", jsx: "automatic", alias: { "@": path.join(root, "src"), "@cvx": path.join(root, "convex") },
    plugins: [{ name: "invoice-fixture", setup(build) {
      build.onResolve({ filter: /\.module\.css$/ }, args => ({ path: path.resolve(path.dirname(args.importer), args.path), namespace: "fixture" }));
      build.onResolve({ filter: /^convex\/react$|^convex\/server$|^@cvx\/_generated\/api$|^@\/components\/SmartImage$|^@\/lib\/pricing$|^@\/lib\/bookingDisplay$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
        if (args.path.endsWith(".module.css")) {
          const names = [...new Set([...css.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)].map(match => match[1]))];
          return { loader: "js", contents: `export default ${JSON.stringify(Object.fromEntries(names.map(name => [name, name])))};` };
        }
        if (args.path === "convex/react") return { loader: "js", contents: `export const useQuery=(ref,args)=>args==='skip'?undefined:ref==='deliveryInvoice:customerReceiptSummaries'?window.__failDeliveryReceiptRead&&!args.refreshKey?new Error('fixture delivery read failed'):(window.__fixture.deliveryReceipts??[]).filter(row=>args.bookingIds.includes(row.bookingId)):ref.endsWith(':supplementalInvoiceSummaries')?(()=>{(window.__invoiceSummaryReads??=[]).push({ref,count:args.bookingIds.length,refreshKey:args.refreshKey});if(window.__silentOlderInvoiceBatch&&ref.startsWith('rentalExtensions')&&args.bookingIds.includes('older-invoice-100')&&(args.refreshKey??0)<2)return undefined;if(window.__failedInvoiceRead===ref||args.bookingIds.length>100||window.__failOlderInvoiceBatch&&args.bookingIds.includes('older-invoice-100')&&!args.refreshKey)return new Error('fixture summary read failed');const row=ref.startsWith('rentalAdditionState')?window.__fixture.additionSummary:window.__fixture.extensionSummary;const older=ref.startsWith('rentalExtensions')&&window.__olderExtension;return [row,older].filter(row=>row&&args.bookingIds.includes(row.bookingId))})():window.__failedInvoiceRead===ref?new Error('fixture invoice read failed'):window.__silentInvoiceRead===ref?undefined:ref==='bookings.returnStatementData'?window.__fixture.returnRecord:ref==='bookings.invoiceData'?window.__fixture.detail:ref==='rentalAdditionState:supplementalInvoiceData'?window.__fixture.additionInvoice:ref==='rentalExtensions:supplementalInvoiceData'?window.__fixture.extensionInvoice:null;export const usePaginatedQuery=()=>{if(window.__invoiceListReadFails)throw Error('fixture page load failed');return {status:'CanLoadMore',results:window.__fixture.rentals,loadMore:()=>{window.__invoiceListReadFails=true;window.renderInvoiceFixture()}}};export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));` };
        if (args.path === "convex/server") return { loader: "js", contents: `export const makeFunctionReference=name=>name;export const getFunctionName=ref=>ref;` };
        if (args.path === "@cvx/_generated/api") return { loader: "js", contents: `export const api=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});` };
        if (args.path === "@/components/SmartImage") return { loader: "jsx", contents: `export const SmartImage=()=>null;` };
        if (args.path === "@/lib/pricing") return { loader: "js", contents: `export const formatGbp=value=>'£'+Number(value||0).toFixed(2);` };
        if (args.path === "@/lib/bookingDisplay") return { loader: "js", contents: `export const fmtDateYear=value=>new Date(value).toLocaleDateString('en-GB');` };
        throw Error(`Unexpected fixture import: ${args.path}`);
      });
    }}],
  });
  const server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
    response.setHeader("content-type", "text/html");
    response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;padding:12px;background:#101113;color:#eee;font:14px Arial"><main id="host"><div id="root"></div></main><script src="/fixture.js"></script>');
  });
  const chromePath = process.env.DBC_CHROME_PATH || (fs.existsSync("/opt/google/chrome/chrome") ? "/opt/google/chrome/chrome" : "google-chrome");
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: directory, binary: chromePath })).chrome;
  let client;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let cdpPort;
    for (let attempt = 0; attempt < 100 && !cdpPort; attempt++) {
      try { cdpPort = global.__dbcLaunch0.port; }
      catch { await wait(100); }
    }
    assert(cdpPort, "Headless Chrome started");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${cdpPort}`;
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Runtime.enable");

    async function load(width, layout = "full", role = "admin") {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width <= 600 });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?layout=${layout}&role=${role}` });
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await client.evaluate(`!!document.querySelector('[data-testid="invoice-library"] .toolbar')`)) return;
        await wait(40);
      }
      throw Error(`Invoice library did not render at ${width}px (${layout})`);
    }
    if (process.env.DBC_ADMIN_CANCELLED_INVOICE_ONLY === "1" || process.env.DBC_RENTER_CANCELLED_INVOICE_ONLY === "1") {
      const role = process.env.DBC_RENTER_CANCELLED_INVOICE_ONLY === "1" ? "renter" : "admin";
      for (const width of [320, 1280]) {
        await load(width, "full", role);
        await client.evaluate(`(()=>{
          const base=window.__fixture.rentals[1];
          window.__fixture.rentals=[
            {...base,_id:"old-paid-ELIG0001",status:"cancelled",hasPayment:false,receiptAvailable:true,guestName:"Eligible cancellation"},
            {...base,_id:"unverified-HIDE0001",status:"cancelled",hasPayment:true,receiptTotal:180,receiptAvailable:false,guestName:"Hidden cancellation"},
          ];
          window.renderInvoiceFixture();
        })()`);
        for(let attempt=0;attempt<80&&!await client.evaluate(`document.querySelector('[data-testid="invoice-document-row"]')?.textContent.includes("DBC-ELIG0001")`);attempt++)await wait(25);
        const row = await client.evaluate(`[...document.querySelectorAll('[data-testid="invoice-document-row"]')].map(row=>row.textContent)`);
        assert.equal(row.length,1,"Only the server-authorized cancelled receipt is listed");
        assert.match(row[0],/DBC-ELIG0001/);
        assert.doesNotMatch(row[0],/DBC-HIDE0001/);
      }
      console.log(`PASS ${role} invoice library displays only eligible cancelled receipts.`);
      return;
    }
    if (process.env.DBC_STANDALONE_RETURN_ONLY === "1") {
      for (const width of [320,1280]) {
        await load(width,"full","renter");
        await client.evaluate(`window.__fixture.rentals=[{...window.__fixture.rentals[1],status:'returned',receiptAvailable:false,hasReturnStatement:true,returnStatementIssuedAt:Date.now()}];window.__fixture.detail=null;window.__fixture.returnRecord={returnStatement:{number:'DBC-R-TEST01',securityRefunded:50,damageTotal:7,damageFromHold:0,lateAssessed:3}};window.renderInvoiceFixture()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-document-phase="return"] button')`);i++)await wait(30);
        await client.evaluate(`document.querySelector('[data-document-phase="return"] button').click()`);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="return-statement-detail"]').innerText`),/Security payment refunded\s+£50\.00/);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-document-phase="receipt"]')`),false);
        assert(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`));
        await client.evaluate(`document.querySelector('[data-testid="invoice-detail"] .openPdf').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('dialog[open] iframe')`);i++)await wait(30);
        assert.equal(await client.evaluate(`window.__fetches.at(-1)?.url`),'/api/invoice/confirmed-test01?phase=return');
      }
      console.log('PASS issued return statement renders and opens its PDF without an original rental invoice at 320px and 1280px');
      return;
    }
    if (process.env.DBC_RENTER_DELIVERY_RECEIPTS_ONLY === "1") {
      for (const width of [320, 1280]) {
        await load(width, "full", "renter");
        await client.evaluate(`(() => {
          const base = { bookingId: "confirmed-test01", issuedAt: Date.UTC(2026, 11, 12), originalInvoiceNumber: "ORIGINAL-DOCUMENT-393mcm13bjwqv2xzqclxbllfpv625lyb" };
          window.__fixture.deliveryReceipts = [
            { ...base, receiptId: "outward-123", number: "DBC-D-OUTWARD-393mcm13bjwqv2xzqclxbllfpv625lyb", deliveryLegs: "one_way", amountPence: 2400, cardPaidPence: 1800, creditAppliedPence: 600 },
            { ...base, receiptId: "collection-456", number: "DBC-D-COLLECTION", deliveryLegs: "collection_only", amountPence: 0, cardPaidPence: 0, creditAppliedPence: 0 },
            { ...base, bookingId: "unloaded-booking", receiptId: "unrelated-789", number: "DBC-D-UNRELATED", deliveryLegs: "round_trip", amountPence: 700, cardPaidPence: 700, creditAppliedPence: 0 },
          ];
          window.__failDeliveryReceiptRead = true;
          window.renderInvoiceFixture();
        })()`);
        for (let attempt = 0; attempt < 80 && !await client.evaluate(`!!document.querySelector('[data-testid="invoice-summaries-error"]')`); attempt++) await wait(25);
        await client.evaluate(`document.querySelector('[data-testid="invoice-summaries-error"] button').click()`);
        for (let attempt = 0; attempt < 80 && await client.evaluate(`document.querySelectorAll('[data-document-phase="delivery-receipt"]').length`) !== 2; attempt++) await wait(25);
        await client.evaluate(`document.querySelector('[aria-label="Supplementary invoices"]').click()`);
        const receiptRows = await client.evaluate(`[...document.querySelectorAll('[data-document-phase="delivery-receipt"]')].map(row => row.textContent)`);
        assert.equal(receiptRows.length, 2);
        assert.match(receiptRows[0], /One-way delivery receipt.*£24.00/);
        assert.match(receiptRows[1], /Return collection receipt.*£0.00/);
        await client.evaluate(`document.querySelector('[data-document-phase="delivery-receipt"] .document').click()`);
        const breakdown = await client.evaluate(`document.querySelector('[data-testid="delivery-receipt-detail"]').innerText`);
        assert.match(breakdown, /Paid by card\s+£18[.]00/);
        assert.match(breakdown, /Account credit applied\s+£6[.]00/);
        assert.match(breakdown, /ORIGINAL-DOC/);
        if (process.env.DBC_DELIVERY_RECEIPT_CAPTURES) {
          const output = process.env.DBC_DELIVERY_RECEIPT_CAPTURES;
          fs.mkdirSync(output, { recursive: true });
          const capture = await client.cmd("Page.captureScreenshot", { format: "png" });
          fs.writeFileSync(path.join(output, `delivery-receipt-${width}.png`), Buffer.from(capture.data, "base64"));
        }
        await client.evaluate(`document.querySelector('[data-testid="invoice-detail"] .openPdf').click()`);
        for (let attempt = 0; attempt < 80 && !await client.evaluate(`document.querySelector('dialog').open`); attempt++) await wait(25);
        const pdf = await client.evaluate(`({ request: window.__fetches.at(-1), download: document.querySelector('dialog a').download })`);
        assert.deepEqual(pdf, { request: { url: "/api/invoice/confirmed-test01?phase=delivery-receipt&receiptId=outward-123", authorization: "Bearer fixture-renter" }, download: "DBC-D-OUTWARD-393mcm13bjwqv2xzqclxbllfpv625lyb.pdf" });
        assert(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`), `Delivery details fit at ${width}px`);
      }
      console.log("PASS renter delivery receipts, payment split and exact token-scoped PDF at 320px and 1280px.");
      return;
    }
    if (process.env.DBC_INVOICE_SUMMARY_PAGING_ONLY === "1") {
      await load(1280);
      await client.evaluate(`(()=>{
        const first=window.__fixture.rentals[1];
        const fillers=Array.from({length:97},(_,i)=>({...first,_id:'invoice-filler-'+i}));
        window.__fixture.rentals=[...window.__fixture.rentals,...fillers];
        window.renderInvoiceFixture();
      })()`);
      for(let i=0;i<80&&await client.evaluate(`document.querySelectorAll('[data-testid="invoice-document-row"]').length`)!==100;i++)await wait(50);
      await client.evaluate(`[...document.querySelectorAll('[data-testid="invoice-document-row"] .document')].find(button=>button.textContent.includes('DBC-EXT-EXT0001')).click()`);
      await client.evaluate(`(()=>{
        const first=window.__fixture.rentals[1];
        window.__olderExtension={...window.__fixture.extensionSummary,bookingId:'older-invoice-100',extensionId:'booking_change_requests-ext0100',number:'DBC-EXT-EXT0100'};
        window.__fixture.rentals.push({...first,_id:'invoice-boundary-099'},{...first,_id:'older-invoice-100'});
        window.renderInvoiceFixture();
      })()`);
      for(let i=0;i<80&&!await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="invoice-document-row"] .document')).some(button=>button.textContent.includes('DBC-EXT-EXT0100'))`);i++)await wait(40);
      assert(await client.evaluate(`!!document.querySelector('[data-testid="extension-invoice-detail"]')`),'Loading page 11 retains the selected extension document');
      assert.match(await client.evaluate(`document.querySelector('[data-testid="invoice-library"]').innerText`),/DBC-EXT-EXT0100/,'The older batch contributes its actual supplement');
      assert(await client.evaluate(`window.__invoiceSummaryReads.every(read=>read.count<=10)`), "Supplement reads stay aligned to stable ten-booking admin pages");
      await client.evaluate(`window.__failOlderInvoiceBatch=true;window.renderInvoiceFixture()`);
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="invoice-summaries-error"]')`);i++)await wait(40);
      assert(await client.evaluate(`!!document.querySelector('[data-testid="extension-invoice-detail"]')`),'An older batch failure does not close an unaffected invoice');
      assert(await client.evaluate(`!!document.querySelector('[data-testid="invoice-summaries-error"]')`),'A batch error is reported beside the working documents');
      await client.evaluate(`document.querySelector('[data-testid="invoice-summaries-error"] button').click()`);
      for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('[data-testid="invoice-summaries-error"]')`);i++)await wait(40);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="invoice-summaries-error"]')`),false,"The failed batch recovers");
      assert.match(await client.evaluate(`document.body.innerText`),/DBC-EXT-EXT0100/,'Retry restores the failed batch');
      const retriedBatches = await client.evaluate(`window.__invoiceSummaryReads.filter(read=>read.refreshKey)`);
      assert(retriedBatches.length > 0 && retriedBatches.every(read => read.count === 1), 'Retry re-keys only failed batches');
      await client.evaluate(`(() => {
        const schedule=window.setTimeout;
        window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===15000?150:delay,...args);
        window.__silentOlderInvoiceBatch=true;
        window.renderInvoiceFixture();
      })()`);
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="invoice-summaries-error"]')`);i++)await wait(40);
      assert(await client.evaluate(`!!document.querySelector('[data-testid="extension-invoice-detail"]')`),'The selected invoice remains visible during an older batch stall');
      await client.evaluate(`document.querySelector('[data-testid="invoice-summaries-error"] button').click()`);
      for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('DBC-EXT-EXT0100')`);i++)await wait(40);
      assert.match(await client.evaluate(`document.body.innerText`),/DBC-EXT-EXT0100/,'The older extension reappears after a scoped retry');
      const secondRetries = await client.evaluate(`window.__invoiceSummaryReads.filter(read=>read.refreshKey===2)`);
      assert(secondRetries.length > 0 && secondRetries.every(read=>read.count===1&&read.ref.startsWith('rentalExtensions')),'A stalled batch retry leaves every successful batch unchanged');
      console.log("PASS invoice history keeps selected and older supplementary documents across pages, and retries failed batches independently.");
      return;
    }
    if(process.env.DBC_ADMIN_INVOICE_PAGE_RETRY_ONLY==='1'){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:900,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?paginated`});
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="invoice-library"] footer button')`);i++)await wait(50);
      await client.evaluate(`document.querySelector('[data-testid="invoice-library"] footer button').click()`);
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="admin-invoice-list-error"]')`);i++)await wait(50);
      assert(await client.evaluate(`!!document.querySelector('#adjacent-control') && !!document.querySelector('[data-testid="admin-invoice-list-error"]')`),'The page failure is isolated from other admin controls.');
      await client.evaluate(`window.__invoiceListReadFails=false;document.querySelector('[data-testid="admin-invoice-list-error"] button').click()`);
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="invoice-document-row"]')`);i++)await wait(50);
      assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="invoice-document-row"]').length`),3);
      console.log('PASS admin invoice pagination failure stays within the library and retries in place.');
      return;
    }
    async function metrics() {
      return client.evaluate(`(()=>{
        const lib=document.querySelector('[data-testid="invoice-library"]');
        const list=lib.querySelector('.list');
        const detail=lib.querySelector('[data-testid="invoice-detail"]');
        const rows=[...lib.querySelectorAll('[data-testid="invoice-document-row"]')];
        return {viewport:innerWidth, documentWidth:document.documentElement.scrollWidth, libraryWidth:lib.clientWidth,
          libraryOverflow:lib.scrollWidth>lib.clientWidth+1, listOverflow:list?list.scrollWidth>list.clientWidth+1:false,
          rows:rows.map(row=>({width:row.clientWidth,scrollWidth:row.scrollWidth,visible:row.getBoundingClientRect().width>0})),
          body:lib.innerText, tableMode:list?getComputedStyle(list.querySelector('tbody')).display:'none',
          listBounds:list?.getBoundingClientRect().toJSON()??null, detailBounds:detail?.getBoundingClientRect().toJSON()??null,
          detailOverflowY:detail?getComputedStyle(detail).overflowY:null, detailMaxHeight:detail?getComputedStyle(detail).maxHeight:null,
          statusWhiteSpaces:[...lib.querySelectorAll('.status')].map(status=>getComputedStyle(status).whiteSpace)};
      })()`);
    }

    for (const width of [320, 390, 768, 1024, 1280, 1440, 1600]) {
      await load(width);
      const state = await metrics();
      assert(state.documentWidth <= width, `${width}px full invoice view does not widen the page: ${JSON.stringify(state)}`);
      assert(!state.libraryOverflow && !state.listOverflow, `${width}px invoice content stays inside its panel: ${JSON.stringify(state)}`);
      assert.equal(state.rows.length, 3, "A pending Didit booking is excluded while the confirmed rental shows its receipt, paid addition, and paid extension invoices");
      assert.match(state.body, /Waiting for booking confirmation/, "Admin sees why a still-pending rental has no invoice");
      assert.match(state.body, /receipt appears after payment and verification are complete/i, "The notice names both gates for making the receipt available");
      assert.doesNotMatch(state.body, /Payment received/, "Pending PaymentIntent is not mislabeled as settled money");
      if (width <= 600) assert.equal(state.tableMode, "grid", "Phone width converts invoice rows into contained cards");
      if (state.listBounds.width <= 860) assert.equal(state.tableMode, "grid", `${width}px narrow invoice panel uses readable cards`);
      assert(state.statusWhiteSpaces.every(value=>value==="nowrap"), `${width}px rental status labels stay on one line`);
      if ([320,390,768,1024,1280,1440].includes(width)) fs.writeFileSync(`/tmp/dbc-admin-invoice-review-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      console.log(`${width}px full view: library ${state.libraryWidth}px, list mode ${state.tableMode}, rows ${state.rows.length}`);
    }

    await load(1280);
    await client.evaluate(`window.__failedInvoiceRead='bookings.invoiceData';document.querySelector('[data-testid="invoice-document-row"] .document').click()`);
    for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail-read-error"]')`);i++)await wait(50);
    assert(await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail-read-error"]') && document.querySelectorAll('[data-testid="invoice-document-row"]').length===3`),'A detail query failure keeps the invoice list available.');
    await client.evaluate(`window.__failedInvoiceRead=null;document.querySelector('[data-testid="invoice-detail-read-error"] button').click()`);
    for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail-read-error"]')`);i++)await wait(50);

    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail"]')`); attempt++) await wait(25);
    await client.evaluate(`(() => {
      const schedule=window.setTimeout;
      window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===15000?150:delay,...args);
      window.__silentInvoiceRead='bookings.invoiceData';
      document.querySelector('[aria-label="Close document details"]').click();
      document.querySelector('[data-testid="invoice-document-row"] .document').click();
    })()`);
    for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail-read-error"]')`);i++)await wait(50);
    assert(await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail-read-error"]')&&document.querySelectorAll('[data-testid="invoice-document-row"]').length===3`),'A silent invoice read offers a scoped retry while the list stays visible');
    await client.evaluate(`window.__silentInvoiceRead=null;document.querySelector('[data-testid="invoice-detail-read-error"] button').click()`);
    for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="invoice-customer-email"]')`);i++)await wait(50);
    assert(await client.evaluate(`!!document.querySelector('[data-testid="invoice-customer-email"]')`),'Retry restores the selected invoice details');
    let detailState = await metrics();
    assert(detailState.detailBounds, "Selecting an issued invoice opens its detail panel");
    assert(detailState.detailBounds.left >= detailState.listBounds.right, "Wide desktop detail panel sits beside, not over, the invoice list");
    assert.notEqual(detailState.detailOverflowY,"auto","Invoice detail grows with the page instead of trapping content in a nested scroll panel");
    assert.equal(detailState.detailMaxHeight,"none","Invoice detail is not clipped to the viewport height");
    await client.evaluate(`document.querySelector('[data-document-phase="price-adjustment"] .document').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-invoice-detail"]')`); attempt++) await wait(25);
    let additionDetail = await client.evaluate(`document.querySelector('[data-testid="addition-invoice-detail"]')?.innerText||''`);
    assert.match(additionDetail, /Sony 24–70mm lens/);
    assert.match(additionDetail, /Paid by card[\s\S]*£50\.00/);
    assert.match(additionDetail, /Account credit applied · not cash[\s\S]*£20\.00/);
    assert.match(additionDetail, /Card authorisation · not charged[\s\S]*£50\.00/);
    await client.evaluate(`window.__failInvoicePdf=true;document.querySelector('[data-testid="invoice-detail"] .openPdf').click()`);
    await wait(100);
    const pdfFailure = await client.evaluate(`(()=>{const detail=document.querySelector('[data-testid="invoice-detail"]');const error=detail.querySelector('[data-testid="invoice-pdf-error"]');return {heading:detail.querySelector('h3')?.textContent,error:error?.textContent??'',dialogOpen:!!document.querySelector('dialog')?.open,providerError:document.body.innerText.includes('Private synthetic file path')};})()`);
    assert.match(pdfFailure.heading,/DBC-ADD-/);
    assert.match(pdfFailure.error,/couldn’t open this PDF/i);
    assert.equal(pdfFailure.providerError,false);
    assert.equal(pdfFailure.dialogOpen,false);
    await client.evaluate(`document.querySelector('[data-testid="invoice-pdf-retry"]').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('dialog')?.open`); attempt++) await wait(25);
    const additionPdfRequest = await client.evaluate(`window.__fetches.at(-1)?.url`);
    assert.match(additionPdfRequest, /phase=addition/);
    assert.match(additionPdfRequest, /additionId=rental_additions-supp0001/);
    assert.deepEqual(await client.evaluate('window.__fetches.slice(-2)'),await client.evaluate('Array(2).fill(window.__fetches.at(-1))'),'Retry requests the exact same authorized supplementary invoice');
    await client.evaluate(`document.querySelector('dialog')?.close()`);
    await client.evaluate(`window.__acceleratePdfTimeout=true;window.__delayInvoicePdf=true;document.querySelector('[data-testid="invoice-detail"] .openPdf').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="invoice-pdf-retry"]')`); attempt++) await wait(25);
    await client.evaluate(`document.querySelector('[data-testid="invoice-pdf-retry"]').scrollIntoView({block:'center',behavior:'instant'})`);
    fs.writeFileSync("/tmp/dbc-admin-invoice-timeout-retry.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.evaluate(`window.__delayInvoicePdf=false;window.__acceleratePdfTimeout=false;window.__releaseInvoicePdf();`);
    await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('dialog')?.open`),false,'A late invoice response does not open the preview after timeout');
    await client.evaluate(`document.querySelector('[data-testid="invoice-pdf-retry"]').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('dialog')?.open`); attempt++) await wait(25);
    assert.equal(await client.evaluate(`document.querySelector('dialog')?.open`),true,'The same selected invoice opens on retry');
    await client.evaluate(`document.querySelector('dialog')?.close()`);
    await client.evaluate(`([...document.querySelectorAll('[data-document-phase="price-adjustment"] .document')].find(button=>button.textContent.includes('DBC-EXT-'))).click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-invoice-detail"]')`); attempt++) await wait(25);
    const extensionDetail = await client.evaluate(`document.querySelector('[data-testid="extension-invoice-detail"]')?.innerText||''`);
    assert.match(extensionDetail, /Extension · Sony FX3 camera/);
    assert.match(extensionDetail, /Paid by card[\s\S]*£15\.00/);
    assert.match(extensionDetail, /Account credit applied · not cash[\s\S]*£10\.00/);
    assert.match(extensionDetail, /Separate security amount · not in this invoice[\s\S]*£50\.00/);
    await client.evaluate(`document.querySelector('[data-testid="invoice-detail"] .openPdf').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('dialog')?.open`); attempt++) await wait(25);
    const extensionPdfRequest = await client.evaluate(`window.__fetches.at(-1)?.url`);
    assert.match(extensionPdfRequest, /phase=extension/);
    assert.match(extensionPdfRequest, /extensionId=booking_change_requests-ext0001/);
    for (const width of [320, 390, 768, 1024, 1280, 1440]) {
      await load(width);
      await client.evaluate(`document.querySelector('[data-document-phase="price-adjustment"] .document').click()`);
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail"]')`); attempt++) await wait(25);
      detailState = await metrics();
      additionDetail = await client.evaluate(`document.querySelector('[data-testid="addition-invoice-detail"]')?.innerText||''`);
      assert.match(additionDetail, /Account credit applied · not cash/, `${width}px details keep the credit provenance visible`);
      assert(detailState.documentWidth <= width, `${width}px detail view keeps page within viewport`);
      assert(!detailState.libraryOverflow, `${width}px detail view remains inside invoice workspace`);
      assert(detailState.detailBounds && detailState.detailBounds.width <= detailState.libraryWidth + 1, `${width}px detail content fits its workspace`);
      assert.notEqual(detailState.detailOverflowY,"auto",`${width}px invoice details do not create an embedded scroll trap`);
      assert.equal(detailState.detailMaxHeight,"none",`${width}px invoice details can use their natural content height`);
      if(width>=1280)assert(detailState.detailBounds.left>=detailState.listBounds.right,`${width}px detail opens beside the list without overlap`);
      fs.writeFileSync(`/tmp/dbc-admin-invoice-detail-review-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      await client.evaluate(`([...document.querySelectorAll('[data-document-phase="price-adjustment"] .document')].find(button=>button.textContent.includes('DBC-EXT-'))).click()`);
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-invoice-detail"]')`); attempt++) await wait(25);
      const extensionState = await metrics();
      const extensionText = await client.evaluate(`document.querySelector('[data-testid="extension-invoice-detail"]')?.innerText||''`);
      assert.match(extensionText, /Account credit applied · not cash/, `${width}px extension details preserve the credit/cash split`);
      assert(extensionState.documentWidth <= width && !extensionState.libraryOverflow && extensionState.detailBounds?.width <= extensionState.libraryWidth + 1, `${width}px extension invoice detail fits its workspace`);
      if (width === 320) fs.writeFileSync("/tmp/dbc-admin-extension-invoice-detail-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      console.log(`${width}px detail view: ${Math.round(detailState.detailBounds.width)}px panel, page ${detailState.documentWidth}px`);
    }

    await load(320);
    await client.evaluate(`document.querySelector('[data-testid="invoice-document-row"] .document').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail"]')`); attempt++) await wait(25);
    await client.evaluate(`document.querySelector('[data-testid="invoice-detail"] .openPdf').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('dialog')?.open`); attempt++) await wait(25);
    const preview = await client.evaluate(`(()=>{const dialog=document.querySelector('dialog'),frame=dialog?.querySelector('iframe');return{open:!!dialog?.open,width:dialog?.getBoundingClientRect().width,right:dialog?.getBoundingClientRect().right,frameWidth:frame?.getBoundingClientRect().width,viewport:innerWidth}})()`);
    assert(preview.open && preview.width <= 320 && preview.right <= 320 && preview.frameWidth <= preview.width, `PDF preview fits phone viewport: ${JSON.stringify(preview)}`);

    await load(1440, "compact");
    await client.evaluate(`(()=>{const host=document.querySelector('#host');host.style.height='420px';host.style.overflowY='auto'})()`);
    let compactState = await metrics();
    assert(compactState.libraryWidth <= 360, "Account invoice pane respects its narrow parent, not the desktop viewport");
    assert(!compactState.libraryOverflow && !compactState.listOverflow, "Compact account invoice pane has no clipping or horizontal overflow");
    assert.equal(compactState.tableMode, "grid", "Compact account panel uses readable invoice cards");
    await client.evaluate(`document.querySelector('[data-testid="invoice-document-row"] .document').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail"]')`); attempt++) await wait(25);
    compactState = await metrics();
    const receiptInRail = `(()=>{const host=document.querySelector('#host'),panel=document.querySelector('[data-testid="invoice-detail"]');return !!host&&!!panel&&host.scrollTop>0&&panel.getBoundingClientRect().top<host.getBoundingClientRect().bottom-40})()`;
    let receiptVisible = false;
    for (let attempt = 0; attempt < 80 && !receiptVisible; attempt++) {
      receiptVisible = await client.evaluate(receiptInRail);
      if (!receiptVisible) await wait(25);
    }
    assert(receiptVisible, "Selecting a receipt brings its details into the narrow rail viewport on desktop");
    assert(!compactState.libraryOverflow && !compactState.listOverflow, "Compact invoice detail stays inside its profile panel");
    assert(compactState.detailBounds.width <= compactState.libraryWidth + 1, "Compact detail does not escape its account panel");
    fs.writeFileSync("/tmp/dbc-admin-invoice-compact-360.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.evaluate(`(() => {
      const host=document.querySelector('#host');host.style.overflowAnchor='none';
      window.__silentInvoiceRead='bookings.invoiceData';window.renderInvoiceFixture();
    })()`);
    await wait(80);
    await client.evaluate(`(() => {
      document.querySelector('#host').scrollTop=0;
      window.__silentInvoiceRead=null;window.renderInvoiceFixture();
    })()`);
    await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('#host').scrollTop`),0,
      'A reactive invoice detail update must not pull the reader back to the selected document');
    await client.evaluate(`window.__delayInvoicePdf=true;document.querySelector('[data-testid="invoice-detail"] .openPdf').click()`);
    await client.evaluate(`document.querySelector('button[aria-label="Return settlements"]').click();window.__releaseInvoicePdf()`);
    await wait(60);
    assert.equal(await client.evaluate(`!!document.querySelector('dialog[open]')`),false,"An invoice PDF response cannot open after changing the document filter");
    await client.evaluate(`document.querySelector('button[aria-label="All loaded documents"]').click()`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail"]')`),false,"Returning to all documents does not reopen the discarded selection");
    for (const width of [320, 390]) {
      await load(width, "compact");
      const mobileCompact = await metrics();
      const headingSize = await client.evaluate(`parseFloat(getComputedStyle(document.querySelector('[data-testid="invoice-toolbar"] h2')).fontSize)`);
      assert(!mobileCompact.libraryOverflow && !mobileCompact.listOverflow && mobileCompact.documentWidth <= width, `${width}px compact billing panel stays within its parent: ${JSON.stringify(mobileCompact)}`);
      assert(headingSize <= 16, `${width}px compact billing heading stays compact: ${headingSize}px`);
      fs.writeFileSync(`/tmp/dbc-admin-invoice-compact-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      await client.evaluate(`document.querySelector('[data-testid="invoice-document-row"] .document').click()`);
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail"]')`); attempt++) await wait(25);
      const mobileCompactDetail = await metrics();
      assert(!mobileCompactDetail.libraryOverflow && !mobileCompactDetail.listOverflow && mobileCompactDetail.detailBounds?.width <= mobileCompactDetail.libraryWidth + 1, `${width}px compact invoice detail fits its mobile account panel`);
      if (width === 320) fs.writeFileSync("/tmp/dbc-admin-invoice-compact-detail-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }
    console.log("PASS admin invoice library responsive browser checks: pending verification stays out of issued receipts with a clear status; issued invoice list and detail fit phone, tablet, desktop and compact account panels. Synthetic records only.");

    for (const width of [320, 390, 768, 1024, 1440]) {
      await load(width, "full", "renter");
      let renterState = await metrics();
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="invoice-library"]')?.dataset.admin`), "false", "Renter invoice page does not load admin-only list content");
      assert.equal(renterState.rows.length, 3, "Renter sees the paid rental receipt, applied addition supplement, and applied extension supplement");
      assert.doesNotMatch(renterState.body, /Waiting for booking confirmation|Ella Knott|ella@example/i, "Admin-only pending and customer data are not shown on the renter page");
      assert(renterState.documentWidth <= width && !renterState.libraryOverflow && !renterState.listOverflow, `${width}px renter invoice list stays within the viewport: ${JSON.stringify(renterState)}`);
      if (width <= 600) assert.equal(renterState.tableMode, "grid", `${width}px renter invoices render as readable cards`);
      await client.evaluate(`document.querySelector('[data-testid="invoice-document-row"] .document').click()`);
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="invoice-detail"]')`); attempt++) await wait(25);
      renterState = await metrics();
      const contact = await client.evaluate(`(()=>{const root=document.querySelector('[data-testid="invoice-detail"]');return{email:root?.querySelector('[data-testid="invoice-customer-email"]')?.textContent.trim(),phone:root?.querySelector('[data-testid="invoice-customer-phone"]')?.textContent.trim(),phoneHref:root?.querySelector('[data-testid="invoice-customer-phone"]')?.getAttribute('href'),address:root?.querySelector('[data-testid="invoice-customer-address"]')?.textContent.trim(),name:root?.querySelector('.customerName')?.textContent.trim()}})()`);
      assert.deepEqual(contact,{email:"renter@example.invalid",phone:"+44 (0)20 7946 0958",phoneHref:"tel:+442079460958",address:"Synthetic renter billing address · 14 Example Street, London E1 1AA",name:"Alex Renter"},`${width}px invoice detail shows the booking contact information`);
      assert(renterState.documentWidth <= width && !renterState.libraryOverflow && renterState.detailBounds?.width <= renterState.libraryWidth + 1, `${width}px renter invoice detail fits its workspace: ${JSON.stringify(renterState)}`);
      if (width === 320 || width === 1440) fs.writeFileSync(`/tmp/dbc-renter-invoice-detail-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      if (width === 320) {
        await client.evaluate(`document.querySelector('[data-testid="invoice-detail"] .openPdf').click()`);
        for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('dialog')?.open`); attempt++) await wait(25);
        const download = await client.evaluate(`(()=>{const dialog=document.querySelector('dialog'),link=dialog?.querySelector('a[download]');return{open:!!dialog?.open,width:dialog?.getBoundingClientRect().width,right:dialog?.getBoundingClientRect().right,downloadName:link?.download,blobUrl:link?.href?.startsWith('blob:')}})()`);
        assert(download.open && download.width <= 320 && download.right <= 320 && download.downloadName === "DBC-D-TEST01.pdf" && download.blobUrl, `Renter PDF preview and download link work on phone: ${JSON.stringify(download)}`);
        assert.deepEqual(await client.evaluate(`window.__fetches.at(-1)`),{url:"/api/invoice/confirmed-test01",authorization:"Bearer fixture-renter"},"Renter invoice download uses the authenticated account token");
      }
      await client.evaluate(`document.querySelector('dialog')?.close()`);
      await client.evaluate(`([...document.querySelectorAll('[data-document-phase="price-adjustment"] .document')].find(button=>button.textContent.includes('DBC-EXT-'))).click()`);
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-invoice-detail"]')`); attempt++) await wait(25);
      renterState = await metrics();
      const extensionRenterDetail = await client.evaluate(`document.querySelector('[data-testid="extension-invoice-detail"]')?.innerText||''`);
      assert.match(extensionRenterDetail, /Paid by card[\s\S]*£15\.00/);
      assert.match(extensionRenterDetail, /Account credit applied · not cash[\s\S]*£10\.00/);
      assert(renterState.documentWidth <= width && !renterState.libraryOverflow && renterState.detailBounds?.width <= renterState.libraryWidth + 1, `${width}px renter extension invoice detail fits its workspace`);
      console.log(`${width}px renter invoice detail: ${Math.round(renterState.detailBounds.width)}px panel, page ${renterState.documentWidth}px`);
    }
    await load(1280, "full", "renter");
    await client.evaluate(`document.querySelector('[data-document-phase="price-adjustment"] .document').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-invoice-detail"]')`); attempt++) await wait(25);
    const renterAdditionDetail = await client.evaluate(`document.querySelector('[data-testid="addition-invoice-detail"]')?.innerText||''`);
    assert.match(renterAdditionDetail, /Account credit applied · not cash/);
    await client.evaluate(`document.querySelector('[data-testid="invoice-detail"] .openPdf').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('dialog')?.open`); attempt++) await wait(25);
    assert.deepEqual(await client.evaluate(`window.__fetches.at(-1)`),{url:"/api/invoice/confirmed-test01?phase=addition&additionId=rental_additions-supp0001",authorization:"Bearer fixture-renter"},"Renter can open the separate addition document through their own session");
    await client.evaluate(`document.querySelector('dialog')?.close()`);
    await client.evaluate(`([...document.querySelectorAll('[data-document-phase="price-adjustment"] .document')].find(button=>button.textContent.includes('DBC-EXT-'))).click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-invoice-detail"]')`); attempt++) await wait(25);
    const renterExtensionDetail = await client.evaluate(`document.querySelector('[data-testid="extension-invoice-detail"]')?.innerText||''`);
    assert.match(renterExtensionDetail, /Account credit applied · not cash/);
    assert.match(renterExtensionDetail, /Paid by card[\s\S]*£15\.00/);
    await client.evaluate(`document.querySelector('[data-testid="invoice-detail"] .openPdf').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('dialog')?.open`); attempt++) await wait(25);
    assert.deepEqual(await client.evaluate(`window.__fetches.at(-1)`),{url:"/api/invoice/confirmed-test01?phase=extension&extensionId=booking_change_requests-ext0001",authorization:"Bearer fixture-renter"},"Renter can open the separate extension document through their own session");
    console.log("PASS renter invoice page: account-only documents, authorized PDF preview/download, name/email/phone/address contact details, and responsive list/detail at 320/390/768/1024/1440. Synthetic records only.");
  } finally {
    if (client) { client.close(); try { await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`); } catch {} }
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
