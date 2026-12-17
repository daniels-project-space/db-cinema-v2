const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const postcss = require("postcss");
const root = path.resolve(__dirname, "..");
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", `${helper.slice(0, helper.indexOf("const { ConvexHttpClient }"))};return connect;`)(require);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-return-claim-ui-"));
  let server;
  let client;
  let browser;
  try {
    const booking = {
      _id: "booking-fixture", status: "active", securityPolicyVersion: "2026-11-immediate-claim-v2",
      guestEmail: "fixture@example.invalid", fulfilment: "pickup", total: 100, depositAmount: 0,
      depositHoldAmount: 0, savedCardLimit: 50, replacementValues: [{ listingId: "lens", unitPence: 100000 }],
      returnTime: "20:00", returnDecision: null,
      lineItems: [{ listingId: "lens", title: "Fixture lens", qty: 1, start: Date.now() - 86400000, end: Date.now() - 86400000, lineTotal: 100, dailyRate: 100 }],
    };
    const holdBooking = { ...booking, _id: "card-hold-booking-fixture", securityPolicyVersion: "2026-11-card-hold-v1", savedCardLimit: 0, depositHoldAmount: 50, returnDecision: null };
    const cashBooking = { ...booking, _id: "cash-booking-fixture", securityPolicyVersion: "2026-10-refundable-deposit-v1", depositAmount: 49.99, returnDecision: null };
    const mixedBooking = { ...cashBooking, _id: "mixed-booking-fixture", depositHoldAmount: 50, depositHoldStatus: "captured" };
    const multiBooking = { ...booking, _id: "multi-booking-fixture", lineItems: [{ ...booking.lineItems[0], qty: 2 }] };
    const savedClaimBooking = { ...booking, _id: "saved-claim-booking-fixture", returnDecision: { actualReturnedAt: Date.now() - 60000, damageKept: 0, chargeLate: true, lateClaimReason: "Documented late return claim.", lateClaimPolicyVersion: "owner-claim-v1", ownerClaimAuthorizedAt: Date.now() - 30000, claimEvidenceIds: ["evidence-fixture"], inspection: [{ key: "legacy:0:0", condition: "good", details: "", openCase: false }] } };
    const partialBooking = { ...booking, _id: "partial-return-fixture", lineItems:[
      {...booking.lineItems[0],title:"Collected camera",qty:2,lineInstanceId:"collected-camera",dailyRate:20,lateRateBasis:"unit-v1",returnTime:"18:00"},
      {...booking.lineItems[0],title:"Uncollected lens",qty:1,lineInstanceId:"uncollected-lens",dailyRate:50,lateRateBasis:"unit-v1",returnTime:"16:00"},
    ] };
    const partialCustody = [{lineInstanceId:"collected-camera",handedOver:1},{lineInstanceId:"uncollected-lens",handedOver:0}];
    const invalidClockBooking = { ...booking, _id:"invalid-return-clock-fixture", returnTime:"old-format" };
    const moduleStyles = [];
    const statementDownloads = [];
    const schedule = { legacy: true, items: [{ key: "legacy:0:0", title: "Fixture lens", imageSources: [], sku: "FX-01" }] };
    const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {ReturnRentalForm} from './src/components/admin/ReturnRentalForm';const root=createRoot(document.getElementById('root'));window.renderInvalidReturnFixture=(timestamp)=>root.render(<ReturnRentalForm booking={{...${JSON.stringify(savedClaimBooking)},_id:'invalid-'+String(timestamp),returnDecision:{...${JSON.stringify(savedClaimBooking.returnDecision)},actualReturnedAt:timestamp}}} token="fixture-token" onClose={()=>{}}/>);window.renderInvalidClockFixture=()=>{window.fixtureReturnCustody=undefined;window.fixtureUseRealQuote=true;root.render(<ReturnRentalForm booking={${JSON.stringify(invalidClockBooking)}} token="fixture-token" onClose={()=>{}}/>)};window.renderPartialReturnFixture=()=>{window.fixtureReturnCustody=${JSON.stringify(partialCustody)};root.render(<ReturnRentalForm booking={${JSON.stringify(partialBooking)}} token="fixture-token" onClose={()=>{}}/>)};window.renderSavedClaimFixture=()=>root.render(<ReturnRentalForm booking={${JSON.stringify(savedClaimBooking)}} token="fixture-token" onClose={()=>{}}/>);window.renderUpdatedBooking=(snapshot,status,patch)=>root.render(<ReturnRentalForm booking={{...${JSON.stringify(booking)},controlsSnapshot:snapshot,...(status?{status}:{}),...patch}} token="fixture-token" onClose={()=>{}}/>);window.renderHoldFixture=()=>root.render(<ReturnRentalForm booking={${JSON.stringify(holdBooking)}} token="fixture-token" onClose={()=>{}}/>);window.renderMixedFixture=()=>root.render(<ReturnRentalForm booking={${JSON.stringify(mixedBooking)}} token="fixture-token" onClose={()=>{}}/>);window.renderCashFixture=(update)=>root.render(<ReturnRentalForm booking={{...${JSON.stringify(cashBooking)},...update}} token="fixture-token" onClose={()=>{}}/>);window.renderMultiFixture=()=>root.render(<ReturnRentalForm booking={${JSON.stringify(multiBooking)}} token="fixture-token" onClose={()=>{}}/>);root.render(<ReturnRentalForm booking={${JSON.stringify(booking)}} token="fixture-token" onClose={()=>{}}/>);`;
    await esbuild.build({
      stdin: { contents: entry, resolveDir: root, loader: "tsx" },
      outfile: path.join(directory, "fixture.js"),
      bundle: true, platform: "browser", format: "iife", jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
      plugins: [{
        name: "return-claim-fixtures",
        setup(build) {
          build.onLoad({ filter: /\.module\.css$/ }, (args) => {
            const css = fs.readFileSync(args.path, "utf8");
            moduleStyles.push(css);
            const names = [...new Set([...css.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)].map((match) => match[1]))];
            return { loader: "js", contents: `export default ${JSON.stringify(Object.fromEntries(names.map((name) => [name, name])))};` };
          });
          build.onResolve({ filter: /(@cvx\/_generated\/api|convex\/react|convex\/server|ReturnSettlementReview|ReturnInspectionHistory|\.\.\/SmartImage|@\/lib\/pricing|@cvx\/lib\/lateFee)$/ }, (args) => ({ path: args.path, namespace: "fixture" }));
          build.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => {
            let contents;
            if (args.path.endsWith("_generated/api")) contents = `const refs=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});export const api=refs;`;
            else if (args.path === "convex/server") contents = `export const getFunctionName=ref=>ref;`;
            else if (args.path === "convex/react") contents = `const read=(ref,args)=>ref==='bookings.depositSettlementStatus'?(window.fixtureDepositStatus??{decided:false,capturedHold:{state:'awaiting_approval',amount:15,receipts:[]}}):ref==='returnInspections.schedule'?(window.failedReturnSchedule&&!args?.refreshKey?Error('Fixture schedule unavailable'):({... ${JSON.stringify(schedule)},lateClaimCustody:window.fixtureReturnCustody})):ref==='securityChargeState.evidenceOptions'?(window.failedReturnEvidence&&!args?.refreshKey?Error('Fixture evidence unavailable'):[{id:'evidence-fixture',name:'condition.jpg',uploadedBy:'team',size:1024,contentType:'image/jpeg'},{id:'repair-note-fixture',name:'repair-estimate.txt',uploadedBy:'team',size:100,contentType:'text/plain'}]):null;export const useQuery=(ref,args)=>{const result=read(ref,args);if(result instanceof Error)throw result;return result};export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,read(query,args)]));export const useAction=ref=>async(args)=>{if(ref==='checkout.previewReturned'){window.returnReviewed=args;if(window.stallReturnPreview)return new Promise(resolve=>window.finishReturnPreview=resolve);return {snapshot:window.missingReturnSnapshot?undefined:'fixture-return-snapshot',draft:true,statement:{actualReturnedAt:args.actualReturnedAt,returnTimeEstimate:args.returnTimeEstimate},financial:{},email:{},pdf:{}}}if(ref==='checkout.markReturned'){window.returnCalls=(window.returnCalls??0)+1;window.returnSubmitted=args;if(window.stallSettlement)return new Promise(resolve=>window.finishSettlement=resolve);if(window.rejectDepositRefund)throw Object.assign(Error('review'),{data:{code:'DEPOSIT_REFUND_REVIEW'}});return window.returnResult??{}}return {}};`;
            else if (args.path.includes("ReturnSettlementReview")) contents = `import React from 'react';import styles from './src/components/admin/ReturnRentalForm.module.css';export const ReturnSettlementReview=({enabled,onReview,paymentSummary})=><section className={styles.review}><div className={styles.settlementColumns}>{paymentSummary}<section><h4>Settlement preview</h4><p>Review the return totals before confirming.</p></section></div><button type="button" disabled={!enabled} onClick={onReview}>Review return</button></section>;`;
            else if (args.path.includes("SmartImage")) contents = `import React from 'react';export const SmartImage=({alt})=><span role="img" aria-label={alt}/>;`;
            else if (args.path.includes("pricing")) contents = `export const formatGbp=value=>'£'+Number(value).toFixed(2);`;
            else if (args.path.includes("lateFee")) contents = `import {returnCustodyPricing as project,lateFeeQuote as realQuote,hasAmbiguousBookingLateRate as realAmbiguous} from './convex/lib/lateFee.ts';export const returnCustodyPricing=project;export const lateFeeQuote=(...args)=>(window.fixtureReturnCustody||window.fixtureUseRealQuote)?realQuote(...args):({amount:100,breakdown:[{title:'Fixture lens',days:1,dailyRate:100,amount:100}]});export const hasAmbiguousBookingLateRate=(booking,at)=>(window.fixtureReturnCustody||window.fixtureUseRealQuote)?realAmbiguous(booking,at):booking.lineItems.some(line=>line.qty!==1)||booking.discount>0;`;
            else contents = `import React from 'react';export const ReturnInspectionHistory=()=>null,DepositRefundStatus=()=>null,DepositSettlementControl=()=>null;`;
            return { loader: "tsx", resolveDir: root, contents };
          });
        },
      }],
    });
    const globalCss = (await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css;
    server = http.createServer((req, res) => {
      if (req.url.startsWith("/api/invoice/")) {
        statementDownloads.push({ url: req.url, authorization: req.headers.authorization });
        res.writeHead(200, { "Content-Type": "application/pdf", "Cache-Control": "private, no-store" });
        res.end("%PDF-fixture statement");
      }
      else if (req.url === "/fixture.js") { res.setHeader("Content-Type", "application/javascript"); res.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
      else if (req.url === "/fixture.css") { res.setHeader("Content-Type", "text/css"); res.end(`html,body{margin:0;background:#000;color:#eee}\n${globalCss}\n${moduleStyles.join("\n")}`); }
      else { res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body class="bg-black text-white"><div id="root"></div><script src="/fixture.js"></script>'); }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    if (!process.env.DBC_CDP_URL) {
      const profile = path.join(directory, "chrome");
      browser = spawn(process.env.CHROME_BIN || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
      const portFile = path.join(profile, "DevToolsActivePort");
      for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await wait(100);
      if (!fs.existsSync(portFile)) throw new Error("Temporary Chrome did not start");
      process.env.DBC_CDP_URL = `http://127.0.0.1:${fs.readFileSync(portFile, "utf8").split("\n")[0]}`;
    }
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 820, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[aria-label="Condition for Fixture lens"]')`); attempt++) await wait(50);
    if (process.env.DBC_RETURN_TIMING_LAYOUT_ONLY === "1") {
      for (const [width,height] of [[320,460],[390,590],[768,760]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
        await client.evaluate(`(()=>{
          const details=[...document.querySelectorAll('summary')].find(item=>item.textContent.startsWith('Return time')).parentElement;
          details.open=true;
          const fee=[...details.querySelectorAll('span')].find(item=>item.textContent.startsWith('Fixture lens ·')||item.textContent.startsWith('ProfessionalCineLens'));
          fee.textContent='ProfessionalCineLensWithExtendedAndUnbrokenInventoryDescriptionAndModelNumber · 1 commenced day × £100.00';
          fee.scrollIntoView({block:'center',behavior:'instant'});
        })()`);
        await wait(100);
        const layout=await client.evaluate(`(()=>{
          const detail=[...document.querySelectorAll('summary')].find(item=>item.textContent.startsWith('Return time')).parentElement;
          const name=[...detail.querySelectorAll('span')].find(item=>item.textContent.startsWith('ProfessionalCineLens'));
          const total=name.nextElementSibling;
          const row=name.parentElement.getBoundingClientRect(),label=name.getBoundingClientRect(),amount=total.getBoundingClientRect();
          return {labelFits:name.scrollWidth<=name.clientWidth+1,amountFits:total.scrollWidth<=total.clientWidth+1,inside:row.left>=0&&row.right<=innerWidth&&amount.right<=row.right&&label.right<=amount.left,amount:total.innerText};
        })()`);
        fs.writeFileSync(`/tmp/dbc-return-timing-long-fee-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.deepEqual(layout,{labelFits:true,amountFits:true,inside:true,amount:"£100.00"},`Long item names leave the complete late amount visible at ${width}px`);
      }
      console.log("PASS admin return timing keeps long listing names and late amounts within the drawer.");
      return;
    }
    await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:first-child').click();window.failedReturnEvidence=true;window.renderUpdatedBooking('evidence-failure')`);
    await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('dialog')?.open`),true,'An evidence read failure leaves the return form open');
    assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Review return'))?.disabled`),false,'A clean return can still be reviewed while claim evidence is unavailable');
    await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:nth-child(2)').click();window.failedReturnSchedule=true;window.renderUpdatedBooking('schedule-failure')`);
    await wait(100);
    assert.match(await client.evaluate(`document.querySelector('dialog')?.innerText`),/Couldn’t load the equipment list/);
    fs.writeFileSync("/tmp/dbc-return-equipment-retry-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Review return'))?.disabled`),true,'A required schedule failure blocks settlement');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry equipment list').click()`);
    await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:nth-child(2)')?.getAttribute('aria-pressed')`),'true','Retry retains the unsaved inspection selection');
    await client.evaluate(`[...document.querySelectorAll('summary')].find(summary=>summary.textContent.includes('Return time')).click();[...document.querySelectorAll('label')].find(label=>label.textContent.includes('I am claiming this late amount')).querySelector('input').click()`);
    assert.match(await client.evaluate(`document.querySelector('dialog')?.innerText`),/Couldn’t load evidence/);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry evidence').click()`);
    await wait(100);
    assert.match(await client.evaluate(`document.querySelector('dialog')?.innerText`),/condition.jpg/,'Retry restores evidence choices without leaving the inspection');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for(let i=0;i<80&&!await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Mark all good'))`);i++)await wait(30);
    await client.evaluate(`(()=>{window.stallReturnPreview=true;const original=window.setTimeout;window.setTimeout=(fn,ms,...args)=>original(fn,ms===45000?100:ms,...args);[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Mark all good')).click()})()`);
    await wait(50);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').click()`);
    for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('return review took too long')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.innerText'),/return review took too long/i);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').disabled`),false);
    assert.equal(await client.evaluate('window.returnCalls??0'),0);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').click()`);
    await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:nth-child(2)').click();window.finishReturnPreview({snapshot:'stale'})`);
    for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('inspection changed')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.innerText'),/inspection changed/i);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).disabled`),true);
    await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:first-child').click()`);
    await client.evaluate(`window.stallReturnPreview=false;[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').click()`);
    for(let i=0;i<80&&!await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return'))`);i++)await wait(30);
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return'))`),true);
    await client.evaluate(`window.stallSettlement=true;[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).click()`);
    for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('return outcome is unknown')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.innerText'),/return outcome is unknown/i);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).disabled`),true);
    await client.evaluate(`window.finishSettlement({ok:true,released:0,kept:0,lateAmount:0})`);
    for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('Return recorded')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.innerText'),/Return recorded/);
    assert.equal(await client.evaluate('window.returnCalls'),1);
    for (const width of [320, 390, 768, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 950, deviceScaleFactor: 1, mobile: width === 390 });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[aria-label="Return equipment inspection"]')`); attempt++) await wait(100);
      await client.evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Mark all good'));button?.click()})()`);
      await client.evaluate(`(()=>{const summary=[...document.querySelectorAll('summary')].find(x=>x.textContent.includes('Return time'));summary?.click()})()`);
      const initial = await client.evaluate(`(()=>{const late=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('I am claiming this late amount'));const input=late?.querySelector('input[type=checkbox]'),columns=selector=>{const el=document.querySelector(selector);return el?getComputedStyle(el).gridTemplateColumns.split(' ').length:0};return {checked:input?.checked,text:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth,inspectionColumns:columns('.items'),settlementColumns:columns('.settlementColumns')}})()`);
      assert.equal(initial.checked, false, "late claim must be opt-in");
      assert.match(initial.text, /Mark rental returned/);
      assert.match(initial.text, /No issues found — Mark all good/);
      assert.match(initial.text, /No late fee will be claimed/);
      assert.match(initial.text, /Suggested late charge/);
      assert.match(initial.text, /1 individual item · 1 condition selected/);
      assert.match(initial.text, /No claim means no card charge\./, "The renter-facing no-claim summary reflects the saved-card flow");
      assert.doesNotMatch(initial.text, /active card hold is released|remaining authorisations are released/, "SetupIntent rentals must not be described as holding funds");
      assert.doesNotMatch(initial.text, /Reason for waiving late time/);
      assert.equal(initial.overflow, false, `${width}px layout should not overflow`);
      assert.equal(initial.inspectionColumns, width > 600 ? 2 : 1, `${width}px item inspection uses two columns only when there is room`);
      assert.equal(initial.settlementColumns, width > 600 ? 2 : 1, `${width}px payment/settlement preview uses two columns only when there is room`);
      const estimateVisible = await client.evaluate(`!!document.querySelector('[aria-label="Use scheduled return time as an estimate"]')`);
      assert.equal(estimateVisible, true, "A single precise booked London return slot offers an explicit estimate choice");
      await client.evaluate(`document.querySelector('[aria-label="Use scheduled return time as an estimate"]').click()`);
      const estimateState = await client.evaluate(`(()=>({checked:document.querySelector('[aria-label="Use scheduled return time as an estimate"]')?.checked,inputDisabled:document.querySelector('input[type="datetime-local"]')?.disabled,copy:document.body.innerText}))()`);
      assert.equal(estimateState.checked, true);
      assert.equal(estimateState.inputDisabled, true, "The estimate timestamp cannot be edited while retaining scheduled-time provenance");
      assert.match(estimateState.copy, /It will be labeled as an estimate on the final statement/);
      fs.writeFileSync(`/tmp/dbc-return-estimated-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      await client.evaluate(`(()=>[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Review return'))?.click())()`);
      for (let attempt = 0; attempt < 20 && !await client.evaluate(`!!window.returnReviewed?.returnTimeEstimate`); attempt++) await wait(50);
      const estimatePayload = await client.evaluate(`window.returnReviewed.returnTimeEstimate`);
      assert.deepEqual(estimatePayload, { source: "scheduled_return", scheduledAt: estimatePayload.scheduledAt }, "The admin review freezes the precise scheduled return provenance");
      await client.evaluate(`window.renderUpdatedBooking('new-rental-control-snapshot')`);
      await wait(50);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return'))?.disabled`),true,'A live rental change invalidates the displayed return review before settlement');
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Review return')).click()`);
      await wait(50);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return'))?.disabled`),false,'The return can be reviewed again after the live retrieval changes');
      await client.evaluate(`window.missingReturnSnapshot=true;[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Review return')).click()`);
      await wait(100);
      assert(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).disabled`),'A preview without the authoritative snapshot cannot enable settlement');
      assert.match(await client.evaluate(`document.querySelector('[role="alert"]')?.textContent`)??'',/review the return again/i);
      await client.evaluate(`window.missingReturnSnapshot=false`);
      await client.evaluate(`document.querySelector('[aria-label="Use scheduled return time as an estimate"]').click()`);
      await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:nth-child(2)').click()`);await wait(50);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Mark all good and clear issue details')`),true,'The bulk action discloses that issue details will be cleared even without a damage claim');
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Mark all good and clear issue details').click()`);await wait(50);
      assert.match(await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button[aria-pressed="true"]').textContent`),/Good condition/);
      const defaultScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-return-unclaimed-${width}.png`, Buffer.from(defaultScreenshot.data, "base64"));
      await client.evaluate(`(()=>{const label=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('I am claiming this late amount'));label?.querySelector('input').click()})()`);
      const claim = await client.evaluate(`(()=>({reason:!![...document.querySelectorAll('label')].find(x=>x.textContent.includes('Reason for your claim')),button:[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Review return'))?.disabled}))()`);
      assert.equal(claim.reason, true, "a reason field must appear only after an explicit claim");
      assert.equal(claim.button, true, "a claim without its reason must not proceed");
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Owner return claim code"]')`), true, "a money claim must expose the owner-only code field");
      const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-return-claim-${width}.png`, Buffer.from(screenshot.data, "base64"));
      if (width === 390) {
        const reason = await client.evaluate(`(()=>{const label=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('Reason for your claim'));const input=label?.querySelector('input');input?.focus();input?.select();return !!input})()`);
        assert.equal(reason, true, "the owner must be able to enter a reason before review");
        await client.cmd("Input.insertText", { text: "Documented late return claim for the browser fixture." });
        await client.evaluate(`(()=>{const label=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('condition.jpg'));label?.querySelector('input[type="checkbox"]')?.click()})()`);
        await client.evaluate(`(()=>[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Review return'))?.click())()`);
        await wait(100);
        assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(x=>x.textContent.includes('Confirm return'))?.disabled`), true, "a reason and return preview still cannot authorize a money claim without the owner code");
        const ownerInput = await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Owner return claim code"]');input?.focus();return !!input})()`);
        assert.equal(ownerInput, true);
        await client.cmd("Input.insertText", { text: "a".repeat(64) });
        assert.equal(await client.evaluate(`![...document.querySelectorAll('button')].find(x=>x.textContent.includes('Confirm return'))?.disabled`), true, "after a current preview, explicit owner authorization enables the return");
        assert.match(await client.evaluate('document.body.innerText'),/Confirm return & settle claim/,'The final control identifies the claim rather than presenting a money action as a simple return');
        assert.match(await client.evaluate('document.body.innerText'),/attempt the reviewed card claim/i,'The reviewed return warns that the saved card may be charged');
        await client.evaluate(`(()=>{window.returnResult={};const button=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Confirm return'));button.click();button.click()})()`);await wait(100);
        assert.equal(await client.evaluate("window.returnCalls"),1,"Rapid confirmation submits the return once");
        assert.match(await client.evaluate('document.body.innerText'),/return outcome is unknown/i,'An incomplete response must not claim the return saved or failed');
        assert.doesNotMatch(await client.evaluate('document.body.innerText'),/return recorded|return saved/i);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Owner return claim code"]')?.value`),"","An uncertain result clears the submitted owner authorization");
        assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Confirm return')).disabled`),true,'An uncertain response invalidates the old review before another settlement');
        await client.evaluate(`window.renderUpdatedBooking('returned-fixture-snapshot','returned')`);
        await wait(100);
        assert.equal(await client.evaluate("document.getElementById('return-inspection-title').textContent"), "Return recorded", 'The live rental status confirms the return even if the request lost its receipt');
        assert.match(await client.evaluate('document.body.innerText'), /payment and return statement/i, 'The return status does not establish financial or statement delivery');
        assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent.includes('Confirm return'))`),false,'The recovered result leaves no settlement submit action in the open form');
        assert.equal(await client.evaluate("window.returnCalls"),1,'A live return status update never resends the original request');
        fs.writeFileSync("/tmp/dbc-return-recovered-390.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
        await client.evaluate(`window.renderUpdatedBooking('active-fixture-snapshot','active')`);
        await wait(100);
      }
      await client.evaluate(`(()=>{const input=document.querySelector('.paymentSummary input[type="number"]');input?.focus();input?.select()})()`);
      await client.cmd("Input.insertText", { text: "10" });
      await wait(50);
      const optIn = await client.evaluate(`(()=>{const label=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('I am claiming this amount'));return {visible:!!label,checked:label?.querySelector('input')?.checked,basis:!![...document.querySelectorAll('select')].find(el=>[...el.options].some(o=>o.value==='severe_cosmetic_damage'))}})()`);
      assert.equal(optIn.visible, true, "entering a damage amount must expose an explicit claim opt-in");
      assert.equal(optIn.checked, false, "an entered amount must not be claimed by default");
      assert.equal(optIn.basis, false, "claim-only details stay hidden until the owner opts in");
      await client.evaluate(`(()=>{const label=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('I am claiming this amount'));label?.querySelector('input').click()})()`);
      const basis = await client.evaluate(`(()=>{const select=[...document.querySelectorAll('select')].find(el=>[...el.options].some(o=>o.value==='severe_cosmetic_damage'));return {visible:!!select,options:select?[...select.options].map(o=>o.textContent):[]}})()`);
      assert.equal(basis.visible, true, "new saved-card terms require a specific loss or permanent-damage basis");
      assert.deepEqual(basis.options.slice(1), ["Severe permanent cosmetic damage", "Lost / unreturned item"]);
      await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:nth-child(2)').click()`);await wait(50);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('label')].find(label=>label.textContent.includes('Affected item'))?.querySelector('select')?.value`),'','The affected item requires an explicit selection');
      await client.evaluate(`(()=>{const select=[...document.querySelectorAll('label')].find(label=>label.textContent.includes('Affected item')).querySelector('select');select.value='legacy:0:0';select.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[aria-label="Condition for Fixture lens"] button:first-child').click()})()`);await wait(50);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('label')].find(label=>label.textContent.includes('Affected item'))?.querySelector('select')?.value`),'','Marking the selected item good removes it from the damage claim');
      await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:nth-child(2)').click()`);await wait(50);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('label')].find(label=>label.textContent.includes('Affected item'))?.querySelector('select')?.value`),'','Reopening an issue does not silently restore the prior claim selection');
      await client.evaluate(`document.querySelector('select')?.scrollIntoView({block:'center'})`);
      const basisScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-return-damage-basis-${width}.png`, Buffer.from(basisScreenshot.data, "base64"));

      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].some(x=>x.textContent==='Mark all good and clear issues and damage claim')`), true, 'the action discloses that entered issues and the claim will be cleared');
      await client.evaluate(`(()=>{const input=[...document.querySelectorAll('label')].find(label=>label.textContent.includes('condition.jpg'))?.querySelector('input');if(input&&!input.checked)input.click()})()`);await wait(50);
      assert.equal(await client.evaluate(`!![...document.querySelectorAll('label')].find(label=>label.textContent.includes('condition.jpg'))?.querySelector('input')?.checked`),true,'The draft has selected evidence before resetting');
      await client.evaluate(`(()=>[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Mark all good'))?.click())()`);
      await wait(50);assert.equal(await client.evaluate(`!![...document.querySelectorAll('label')].find(label=>label.textContent.includes('condition.jpg'))?.querySelector('input')?.checked`),false,'Damage evidence must not silently carry into the remaining late claim');
      assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return'))&&!([...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).disabled)`),false,'The prior review cannot authorize the changed claim');
      const cleared = await client.evaluate(`(()=>({amount:document.querySelector('.paymentSummary input[type="number"]')?.value,claim:!![...document.querySelectorAll('label')].find(x=>x.textContent.includes('I am claiming this amount')),basis:!![...document.querySelectorAll('select')].find(el=>[...el.options].some(o=>o.value==='severe_cosmetic_damage')),good:document.querySelector('[aria-label="Condition for Fixture lens"] button[aria-pressed="true"]')?.textContent}))()`);
      assert.equal(Number(cleared.amount), 0, 'marking all items good clears the draft damage amount');
      assert.equal(cleared.claim, false, 'marking all items good clears the draft damage claim');
      assert.equal(cleared.basis, false, 'marking all items good clears the draft damage basis');
      assert.match(cleared.good, /Good condition/);

      await client.evaluate(`window.renderHoldFixture()`);
      await wait(100);
      assert.match(await client.evaluate('document.body.innerText'),/Confirm return & release card hold/,'A clean hold return names the actual settlement action instead of promising an email');
      assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Confirm settlement and email renter/,'The action must not imply email delivery is guaranteed');
      await client.evaluate(`(()=>[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Issues found'))?.click())()`);
      await wait(100);
      await client.evaluate(`(()=>{const textarea=[...document.querySelectorAll('textarea')].find(x=>x.placeholder.includes('damage, loss'));textarea?.focus();textarea?.select()})()`);
      await client.cmd("Input.insertText", { text: "Visible camera casing damage; supporting photo attached." });
      await client.evaluate(`(()=>{const input=document.querySelector('.paymentSummary input[type="number"]');input?.focus();input?.select()})()`);
      await client.cmd("Input.insertText", { text: "25" });
      await client.evaluate(`(()=>{const label=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('I am claiming this amount'));label?.querySelector('input')?.click()})()`);
      await wait(100);
      await client.evaluate(`(()=>{const textarea=[...document.querySelectorAll('textarea')].find(x=>x.placeholder.includes('amount calculation'));textarea?.focus();textarea?.select()})()`);
      await client.cmd("Input.insertText", { text: "Camera casing damage; photo evidence attached; repair estimate £25." });
      await client.evaluate(`(()=>{const select=[...document.querySelectorAll('select')].find(x=>[...x.options].some(option=>option.textContent==='Fixture lens'));if(select)select.value='legacy:0:0';select?.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      const evidenceGate = await client.evaluate(`(()=>{const section=[...document.querySelectorAll('section')].find(x=>x.textContent.includes('Evidence to attach'));return {visible:!!section,checked:section?.querySelector('input[type="checkbox"]')?.checked,reviewDisabled:[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Review return'))?.disabled}})()`);
      assert.equal(evidenceGate.visible, true, "manual card-hold damage claims expose the rental-chat evidence picker");
      assert.equal(evidenceGate.checked, false);
      assert.equal(evidenceGate.reviewDisabled, true, "the owner cannot review a hold capture until evidence is selected");
      await client.evaluate(`(()=>{const label=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('condition.jpg'));label?.querySelector('input[type="checkbox"]')?.click()})()`);
      const reviewState=await client.evaluate(`(()=>({button:[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Review return'))?.disabled,evidence:[...document.querySelectorAll('label')].filter(x=>x.textContent.includes('condition.jpg')).map(x=>x.querySelector('input')?.checked),conditions:[...document.querySelectorAll('[aria-pressed]')].map(x=>[x.textContent,x.getAttribute('aria-pressed')]),selects:[...document.querySelectorAll('select')].map(x=>x.value),inputs:[...document.querySelectorAll('textarea')].map(x=>({placeholder:x.placeholder,value:x.value})),numbers:[...document.querySelectorAll('input[type="number"]')].map(x=>x.value),text:document.body.innerText.slice(-1000)}))()`);
      assert.equal(reviewState.button, false, `selected item evidence enables review while the separate owner code still gates settlement: ${JSON.stringify(reviewState)}`);
      const holdEvidenceScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-return-hold-evidence-${width}.png`, Buffer.from(holdEvidenceScreenshot.data, "base64"));
      await client.evaluate(`window.failReturn=false;window.returnSubmitted=null;window.renderCashFixture()`);
      await wait(100);
      await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:nth-child(2)').click()`);
      await client.evaluate(`document.querySelector('textarea[placeholder*="damage, loss"]').focus()`);
      await client.cmd("Input.insertText", { text: "Fixture damage with documented evidence." });
      await client.evaluate(`document.querySelector('[data-testid="deposit-choose-half"]').click()`);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Deposit amount to keep"]').value`), "25", "the odd-penny preset selects £25.00");
      await client.evaluate(`[...document.querySelectorAll('label')].find(label=>label.textContent.includes('I am claiming this amount')).querySelector('input').click()`);
      await client.evaluate(`document.querySelector('textarea[placeholder*="amount calculation"]').focus()`);
      await client.cmd("Input.insertText", { text: "Fixture damage repair estimate is £25." });
      await client.evaluate(`(()=>{const select=[...document.querySelectorAll('label')].find(label=>label.textContent.includes('Affected item')).querySelector('select');select.value='legacy:0:0';select.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').disabled`), false, "valid itemised cash decision can be reviewed");
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').click()`);
      await wait(100);
      await client.evaluate(`document.querySelector('[aria-label="Owner return claim code"]').focus()`);
      await client.cmd("Input.insertText", { text: "a".repeat(64) });
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).disabled`), false);
      await client.evaluate(`window.returnResult={ok:true,released:24.99,kept:25,lateAmount:0,refundState:'succeeded',holdRefundState:'awaiting_approval',claims:[{kind:'damage',amount:25,status:'needs_attention'}]};[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).click()`);
      await wait(100);
      const submittedCash = await client.evaluate(`window.returnSubmitted`);
      assert.match(await client.evaluate('document.body.innerText'),/Close this window and check the rental’s card claim status/);
      assert.match(await client.evaluate('document.body.innerText'),/Stripe confirmed a refund of £24\.99/);
      assert.match(await client.evaluate('document.querySelector("[data-testid=captured-refund-status]")?.innerText'),/Waiting for Stripe approval/i, 'A separate captured hold awaiting approval is visible even when the cash deposit was refunded');
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Check or retry card claim')`),false,'A completion screen must not offer a retry that cannot run');
      assert.equal(submittedCash.depositKept, 25, "actual return form submits the exact £25.00 retained amount");
      assert.equal(submittedCash.expectedSnapshot, "fixture-return-snapshot", "Settlement uses the exact server-reviewed return snapshot.");
      assert.equal(Math.round(cashBooking.depositAmount * 100) - Math.round(submittedCash.depositKept * 100), 2499, "the remaining refundable balance is £24.99");
      if (width === 390) {
        const previousCalls = await client.evaluate("window.returnCalls");
        await client.evaluate(`window.renderHoldFixture()`);
        await wait(100);
        await client.evaluate(`window.renderCashFixture()`);
        await wait(100);
        await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:first-child').click()`);
        await wait(100);
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').click()`);
        await wait(100);
        await client.evaluate(`window.rejectDepositRefund=true;[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).click()`);
        await wait(100);
        assert.match(await client.evaluate('document.querySelector("dialog").innerText'), /refund needs Stripe review/i, 'The return action reports the stored refund approval requirement');
        const approvalUrl = "https://dashboard.stripe.com/refunds/re_fixture";
        await client.evaluate(`window.fixtureDepositStatus={decided:true,snapshot:'deposit-approval-snapshot',state:'awaiting_approval',amount:49.99,receipts:[{refundId:'re_fixture',status:'awaiting_approval',amount:49.99,approvalUrl:${JSON.stringify(approvalUrl)}}],capturedHold:{state:'not_started',amount:0,receipts:[]}};window.renderCashFixture({status:'returned',returnDecision:{actualReturnedAt:Date.now(),damageKept:0}})`);
        await wait(100);
        const depositApproval = await client.evaluate(`(()=>{const dialog=document.querySelector('dialog');return {heading:dialog.querySelector('h4')?.textContent,payments:dialog.querySelectorAll('[data-testid="deposit-refund-status"]').length,approval:dialog.querySelector('[data-testid="deposit-refund-status"] a')?.getAttribute('href'),submit:[...dialog.querySelectorAll('button')].some(button=>button.textContent.includes('Confirm return'))}})()`);
        assert.deepEqual(depositApproval,{heading:"Return recorded",payments:1,approval:approvalUrl,submit:false},"The open return receipt separates physical completion from the existing Stripe approval and offers no duplicate return submission.");
        assert.equal(await client.evaluate("window.returnCalls"),previousCalls+1,"The booking status update never resends the return.");
        await client.evaluate(`window.rejectDepositRefund=false;window.renderHoldFixture()`);
        await wait(100);
        await client.evaluate(`window.fixtureDepositStatus={decided:true,snapshot:'deposit-pending-snapshot',state:'pending',amount:49.99,receipts:[{refundId:'re_fixture',status:'pending',amount:49.99}],capturedHold:{state:'not_started',amount:0,receipts:[]}};window.renderCashFixture()`);
        await wait(100);
        await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:first-child').click()`);
        await wait(100);
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').click()`);
        await wait(100);
        await client.evaluate(`window.returnResult={ok:true,released:49.99,kept:0,lateAmount:0,refundState:'pending'};[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).click()`);
        await wait(100);
        assert.equal(await client.evaluate(`document.querySelector('dialog h4')?.textContent`),"Return recorded");
        assert.match(await client.evaluate(`document.querySelector('[data-testid="deposit-refund-status"]')?.innerText`),/Refund processing/,"A successful return action with a pending refund shows the live Stripe state.");
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="deposit-refund-status"] button')?.textContent`),"Check Stripe status","Staff can check the original refund from the receipt.");
        await client.evaluate(`window.fixtureDepositStatus=undefined`);
        await client.evaluate(`window.renderUpdatedBooking('unfinished-statement-start','active')`);
        const statementReturnTime = Date.now() - 86400000;
        const unfinishedDecision = {
          startedAt: Date.now() - 1000, actualReturnedAt: statementReturnTime,
          damageKept: 0, chargeLate: false, lateClaimPolicyVersion: "owner-claim-v1", sendReviewRequest: false,
          inspection: [{key:"legacy:0:0",condition:"good",details:"",openCase:false}],
        };
        const callsBeforeStatement = await client.evaluate("window.returnCalls");
        await client.evaluate(`window.renderUpdatedBooking('invalid-stored-statement','returned',{returnDecision:${JSON.stringify(unfinishedDecision)},returnStatement:null,returnStatementStored:true})`);
        await wait(100);
        assert.equal(await client.evaluate("document.getElementById('return-inspection-title').textContent"), "Return recorded");
        assert.equal(await client.evaluate(`[...document.querySelectorAll('dialog button')].some(button=>button.textContent==='Review return')`), false, "A stored record without a valid issue date cannot restart return settlement");
        assert.match(await client.evaluate(`document.querySelector('[data-testid="return-statement-delivery"]').innerText`), /Check the saved issue date/);
        await client.evaluate(`window.renderUpdatedBooking('unfinished-statement-saved','returned',{returnDecision:${JSON.stringify(unfinishedDecision)}})`);
        await wait(100);
        assert.equal(await client.evaluate("document.getElementById('return-inspection-title').textContent"), "Finish return statement");
        assert.equal(await client.evaluate("window.returnCalls"),callsBeforeStatement,"A live unfinished decision never submits automatically");
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Owner return claim code"]')`),false);
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').click()`);
        await wait(100);
        const reviewedStatement = await client.evaluate("window.returnReviewed");
        assert.equal(reviewedStatement.actualReturnedAt,statementReturnTime);
        assert.equal(reviewedStatement.sendReviewRequest,false);
        assert.deepEqual(reviewedStatement.inspection,unfinishedDecision.inspection);
        await client.evaluate(`window.returnResult={ok:true,released:0,kept:0,lateAmount:0};[...document.querySelectorAll('button')].find(button=>button.textContent==='Finish return statement').click()`);
        await wait(100);
        const completedStatement=await client.evaluate("window.returnSubmitted");
        assert.equal(completedStatement.actualReturnedAt,statementReturnTime);
        assert.equal(completedStatement.chargeLate,false);
        assert.equal(completedStatement.sendReviewRequest,false);
        assert.equal(completedStatement.expectedSnapshot,'fixture-return-snapshot');
        assert.equal(await client.evaluate("window.returnCalls"),callsBeforeStatement+1);
        assert.doesNotMatch(await client.evaluate('document.querySelector("dialog").innerText'),/finish return statement/i);
        const downloadButton = '[aria-label="Download return statement PDF"]';
        assert.equal(await client.evaluate(`!!document.querySelector('${downloadButton}')`), false, "A settlement receipt alone does not establish that the PDF was issued");
        await client.evaluate(`window.renderUpdatedBooking('issued-statement','returned',{returnDecision:${JSON.stringify(unfinishedDecision)},returnStatement:{issuedAt:Date.now()},documentAccountId:'fixture-account',returnStatementEmailStatus:'failed'})`);
        await wait(100);
        assert.match(await client.evaluate('document.querySelector(\'[data-testid="return-statement-delivery"]\').innerText'), /Email failed/);
        await client.evaluate(`window.fixtureDownloaded=null;HTMLAnchorElement.prototype.click=function(){window.fixtureDownloaded=this.download};document.querySelector('${downloadButton}').click()`);
        for(let i=0;i<60&&!await client.evaluate('!!window.fixtureDownloaded');i++) await wait(20);
        assert.deepEqual(statementDownloads, [{url:"/api/invoice/booking-fixture?phase=return&expectedAccountId=fixture-account",authorization:"Bearer fixture-token"}]);
        assert.equal(await client.evaluate('window.fixtureDownloaded'), "DB-Cinema-return--fixture.pdf");
        await client.evaluate(`window.renderUpdatedBooking('legacy-statement','returned',{returnDecision:${JSON.stringify(unfinishedDecision)},returnStatement:{issuedAt:Date.now()},documentAccountId:null,accountId:'unresolved-account',returnStatementEmailStatus:'sent'})`);
        await wait(100);
        await client.evaluate(`window.fixtureDownloaded=null;document.querySelector('${downloadButton}').click()`);
        for(let i=0;i<60&&!await client.evaluate('!!window.fixtureDownloaded');i++) await wait(20);
        assert.deepEqual(statementDownloads[1], {url:"/api/invoice/booking-fixture?phase=return",authorization:"Bearer fixture-token"});
        assert.equal(await client.evaluate('window.fixtureDownloaded'), "DB-Cinema-return--fixture.pdf");
        assert.equal(await client.evaluate('window.returnCalls'), callsBeforeStatement + 1, "Downloading does not submit settlement again");
      }
      await client.evaluate(`window.renderMixedFixture()`);
      await wait(100);
      const historicalSecurity = await client.evaluate(`document.querySelector('.paymentSummary').innerText`);
      assert.match(historicalSecurity, /Earlier card authorisation\s+£50\.00/);
      assert.match(historicalSecurity, /Any cash or captured hold kept for damage reduces the new claim/);
      assert.doesNotMatch(historicalSecurity, /No security funds were held/);
      await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:nth-child(2)').click()`);
      await client.evaluate(`document.querySelector('textarea[placeholder*="damage, loss"]').focus()`);
      await client.cmd("Input.insertText", { text: "Fixture damage with accompanying photographs." });
      await client.evaluate(`document.querySelector('.paymentSummary input[type="number"]').focus()`);
      await client.cmd("Input.insertText", { text: "55" });
      await client.evaluate(`[...document.querySelectorAll('label')].find(label=>label.textContent.includes('I am claiming this amount')).querySelector('input').click()`);
      assert.equal(await client.evaluate(`(()=>{const section=[...document.querySelectorAll('section')].find(x=>x.querySelector('strong')?.textContent==='Damage photos');return !!section&&section.textContent.includes('condition.jpg')&&!section.textContent.includes('repair-estimate.txt')})()`),true,'Historical capture exposes rental-chat photos without permitting text-only evidence');
      await client.evaluate(`[...document.querySelectorAll('section')].find(x=>x.querySelector('strong')?.textContent==='Damage photos').scrollIntoView({block:'center',behavior:'instant'})`);
      const mixedScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-return-mixed-claim-${width}.png`, Buffer.from(mixedScreenshot.data, "base64"));
      await client.evaluate(`window.renderMultiFixture()`);
      await wait(100);
      await client.evaluate(`(()=>[...document.querySelectorAll('summary')].find(x=>x.textContent.includes('Return time'))?.click())()`);
      const ambiguous = await client.evaluate(`(()=>({text:document.body.innerText,claim:!![...document.querySelectorAll('label')].find(x=>x.textContent.includes('I am claiming this late amount'))}))()`);
      assert.match(ambiguous.text, /late rate needs reconciliation/i);
      assert.equal(ambiguous.claim, false, "an ambiguous quantity rate cannot be selected as a new late claim");
      const ambiguousScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-return-ambiguous-${width}.png`, Buffer.from(ambiguousScreenshot.data, "base64"));
      await client.evaluate(`window.returnSubmitted=null;window.renderSavedClaimFixture()`);
      await wait(100);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Owner return claim code"]')`), false, "a previously authorised frozen claim does not ask for the owner code again");
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').disabled`), false);
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').click()`);
      await wait(100);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).disabled`), false);
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).click()`);
      await wait(100);
      assert.equal(await client.evaluate(`window.returnSubmitted && !('ownerClaimToken' in window.returnSubmitted)`), true, "retry sends no owner secret");
      for (const timestamp of ["undefined", "NaN", "-1", "9000000000000000"]) {
        await client.evaluate(`window.returnSubmitted=null;window.renderInvalidReturnFixture(${timestamp})`);
        await wait(100);
        assert.match(await client.evaluate(`document.querySelector('[role="alert"]')?.textContent`), /saved return time is invalid/i);
        assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').disabled`), true, `invalid saved time ${timestamp} must block review`);
        assert.equal(await client.evaluate(`window.returnSubmitted`), null, "no settlement is submitted for an invalid saved time");
      }
    }
    await client.evaluate(`window.renderPartialReturnFixture()`);
    await wait(100);
    await client.evaluate(`[...document.querySelectorAll('summary')].find(row=>row.textContent.includes('Return time')).click()`);
    const partialReturnText = await client.evaluate(`document.querySelector('dialog').innerText`);
    assert.match(partialReturnText,/Use scheduled return time as an estimate/i);
    assert.match(partialReturnText,/Collected camera · .* commenced days? × £20\.00/);
    assert.doesNotMatch(partialReturnText,/Uncollected lens · .* commenced days?/);
    await client.evaluate(`window.renderInvalidClockFixture()`);
    await wait(100);
    await client.evaluate(`document.querySelector('[aria-label="Condition for Fixture lens"] button:first-child').click();[...document.querySelectorAll('summary')].find(row=>row.textContent.includes('Return time')).click()`);
    await wait(100);
    const invalidClockText = await client.evaluate(`document.querySelector('dialog').innerText`);
    assert.match(invalidClockText,/late rate needs reconciliation before a claim/i);
    assert.doesNotMatch(invalidClockText,/I am claiming this late amount/i);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return')?.disabled`),false,"An invalid historical agreed clock does not disable a clean return review.");
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review return').click()`);
    await wait(100);
    assert.equal(await client.evaluate(`window.returnReviewed?.chargeLate`),false);
    console.log("PASS return claim UI: late fee unchecked; owner code and rental evidence gates work; no mobile/desktop overflow.");
  } finally {
    if (client) { client.close(); await fetch(`${process.env.DBC_CDP_URL || "http://localhost:9224"}/json/close/${client.tabId}`).catch(() => {}); }
    if (browser && browser.exitCode === null) browser.kill();
    if (server) await new Promise((resolve) => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
