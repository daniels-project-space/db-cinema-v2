const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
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
    const multiBooking = { ...booking, _id: "multi-booking-fixture", lineItems: [{ ...booking.lineItems[0], qty: 2 }] };
    const savedClaimBooking = { ...booking, _id: "saved-claim-booking-fixture", returnDecision: { actualReturnedAt: Date.now() - 60000, damageKept: 0, chargeLate: true, lateClaimReason: "Documented late return claim.", lateClaimPolicyVersion: "owner-claim-v1", ownerClaimAuthorizedAt: Date.now() - 30000, claimEvidenceIds: ["evidence-fixture"], inspection: [{ key: "legacy:0:0", condition: "good", details: "", openCase: false }] } };
    const moduleStyles = [];
    const schedule = { legacy: true, items: [{ key: "legacy:0:0", title: "Fixture lens", imageSources: [], sku: "FX-01" }] };
    const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {ReturnRentalForm} from './src/components/admin/ReturnRentalForm';const root=createRoot(document.getElementById('root'));window.renderInvalidReturnFixture=(timestamp)=>root.render(<ReturnRentalForm booking={{...${JSON.stringify(savedClaimBooking)},_id:'invalid-'+String(timestamp),returnDecision:{...${JSON.stringify(savedClaimBooking.returnDecision)},actualReturnedAt:timestamp}}} token="fixture-token" onClose={()=>{}}/>);window.renderSavedClaimFixture=()=>root.render(<ReturnRentalForm booking={${JSON.stringify(savedClaimBooking)}} token="fixture-token" onClose={()=>{}}/>);window.renderHoldFixture=()=>root.render(<ReturnRentalForm booking={${JSON.stringify(holdBooking)}} token="fixture-token" onClose={()=>{}}/>);window.renderCashFixture=()=>root.render(<ReturnRentalForm booking={${JSON.stringify(cashBooking)}} token="fixture-token" onClose={()=>{}}/>);window.renderMultiFixture=()=>root.render(<ReturnRentalForm booking={${JSON.stringify(multiBooking)}} token="fixture-token" onClose={()=>{}}/>);root.render(<ReturnRentalForm booking={${JSON.stringify(booking)}} token="fixture-token" onClose={()=>{}}/>);`;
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
          build.onResolve({ filter: /(@cvx\/_generated\/api|convex\/react|ReturnSettlementReview|ReturnInspectionHistory|DepositRefundStatus|\.\.\/SmartImage|@\/lib\/pricing|@cvx\/lib\/lateFee)$/ }, (args) => ({ path: args.path, namespace: "fixture" }));
          build.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => {
            let contents;
            if (args.path.endsWith("_generated/api")) contents = `const refs=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});export const api=refs;`;
            else if (args.path === "convex/react") contents = `export const useQuery=ref=>ref==='returnInspections.schedule'?${JSON.stringify(schedule)}:ref==='securityChargeState.evidenceOptions'?[{id:'evidence-fixture',name:'condition.jpg',uploadedBy:'team',size:1024}]:null;export const useAction=ref=>async(args)=>{if(ref==='checkout.markReturned'&&window.failReturn)throw Error('Lost connection');if(ref==='checkout.markReturned'){window.returnSubmitted=args;return window.returnResult??{}}return {}};`;
            else if (args.path.includes("ReturnSettlementReview")) contents = `import React from 'react';export const ReturnSettlementReview=({enabled,onReview,paymentSummary})=><section>{paymentSummary}<button type="button" disabled={!enabled} onClick={onReview}>Review return</button></section>;`;
            else if (args.path.includes("SmartImage")) contents = `import React from 'react';export const SmartImage=({alt})=><span role="img" aria-label={alt}/>;`;
            else if (args.path.includes("pricing")) contents = `export const formatGbp=value=>'£'+Number(value).toFixed(2);`;
            else if (args.path.includes("lateFee")) contents = `export const lateFeeQuote=()=>({amount:100,breakdown:[{title:'Fixture lens',days:1,dailyRate:100,amount:100}]});export const hasAmbiguousBookingLateRate=booking=>booking.lineItems.some(line=>line.qty!==1)||booking.discount>0;`;
            else contents = `import React from 'react';export const ReturnInspectionHistory=()=>null,DepositRefundStatus=()=>null,DepositSettlementControl=()=>null;`;
            return { loader: "tsx", resolveDir: root, contents };
          });
        },
      }],
    });
    const globalCss = (await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css;
    server = http.createServer((req, res) => {
      if (req.url === "/fixture.js") { res.setHeader("Content-Type", "application/javascript"); res.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
      else if (req.url === "/fixture.css") { res.setHeader("Content-Type", "text/css"); res.end(`html,body{margin:0;background:#000;color:#eee}\n${globalCss}\n${moduleStyles.join("\n")}`); }
      else { res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body class="bg-black text-white"><div id="root"></div><script src="/fixture.js"></script>'); }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    client = await connect();
    await client.cmd("Page.enable");
    for (const width of [390, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 950, deviceScaleFactor: 1, mobile: width === 390 });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[aria-label="Return equipment inspection"]')`); attempt++) await wait(100);
      await client.evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Mark all good'));button?.click()})()`);
      await client.evaluate(`(()=>{const summary=[...document.querySelectorAll('summary')].find(x=>x.textContent.includes('Return time'));summary?.click()})()`);
      const initial = await client.evaluate(`(()=>{const late=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('I am claiming this late amount'));const input=late?.querySelector('input[type=checkbox]');return {checked:input?.checked,text:document.body.innerText,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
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
        await client.evaluate(`window.failReturn=true;[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Confirm return')).click()`);await wait(100);
        assert.match(await client.evaluate('document.body.innerText'),/return outcome is unknown/i,'A lost response must not claim that the return failed');
        assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Confirm return')).disabled`),true,'A lost response invalidates the old review before another settlement');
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
      await client.evaluate(`window.returnResult={released:0,kept:25,lateAmount:0,claims:[{kind:'damage',amount:25,status:'needs_attention'}]};[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm return')).click()`);
      await wait(100);
      const submittedCash = await client.evaluate(`window.returnSubmitted`);
      assert.match(await client.evaluate('document.body.innerText'),/Close this window and check the rental’s card claim status/);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Check or retry card claim')`),false,'A completion screen must not offer a retry that cannot run');
      assert.equal(submittedCash.depositKept, 25, "actual return form submits the exact £25.00 retained amount");
      assert.equal(Math.round(cashBooking.depositAmount * 100) - Math.round(submittedCash.depositKept * 100), 2499, "the remaining refundable balance is £24.99");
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
    console.log("PASS return claim UI: late fee unchecked; owner code and rental evidence gates work; no mobile/desktop overflow.");
  } finally {
    if (client) { client.close(); await fetch(`${process.env.DBC_CDP_URL || "http://localhost:9224"}/json/close/${client.tabId}`); }
    if (server) await new Promise((resolve) => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
