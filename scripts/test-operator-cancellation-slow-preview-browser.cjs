const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, "..");
  const bundle = await esbuild.build({
    stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {OperatorCancellationChoice} from './src/components/account/OperatorCancellationChoice';createRoot(document.getElementById('root')).render(<OperatorCancellationChoice/>);`, resolveDir: root, loader: "tsx" },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    plugins: [{ name: "fixtures", setup(build) {
      build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "js", contents: args.path === "convex/react"
        ? `export const useAction=ref=>ref==='choose'?window.choose:window.preview;`
        : `export const api={operatorCancellation:{preview:'preview',choose:'choose'}};` }));
    } }],
  });
  const server = http.createServer((request, response) => request.url === "/bundle.js"
    ? response.end(bundle.outputFiles[0].text)
    : response.end(`<div id="root"></div><script>window.calls=0;window.preview=()=>{window.calls++;return new Promise(resolve=>window.resolvePreview=resolve)};window.choose=()=>new Promise(resolve=>window.finishLateChoice=resolve);window.setInterval=(fn)=>{window.poll=fn;return 1};window.clearInterval=()=>{};</script><script src="/bundle.js"></script>`));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-cancel-preview-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore" });
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${profile}/DevToolsActivePort`, "utf8").split("\n")[0]; break; } catch { await wait(100); } } assert(port);
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd("Runtime.enable"); await client.cmd("Page.enable");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/#offer=fixture&proof=secret` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("window.calls === 1"); attempt++) await wait(100);
    assert.equal(await client.evaluate("window.calls"), 1);
    await client.evaluate("window.poll();window.poll()");
    assert.equal(await client.evaluate("window.calls"), 1, "poll ticks do not replace an unresolved preview");
    await client.evaluate(`window.resolvePreview({state:'offered',choice:null,choiceDeadline:Date.now()+3600000,bookingTitle:'Fixture kit',creditAllowed:true,cancellationTermsVersion:'v1',refund:{cardRefundPence:1000,restoredCreditPence:0},credit:{cardRefundPence:0,principalPence:1000,bonusPence:300,creditPence:1300,validDays:365}})`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate("document.body.textContent.includes('Fixture kit')"); attempt++) await wait(30);
    assert.equal(await client.evaluate("document.body.textContent.includes('Fixture kit')"), true, "a slow response renders instead of being perpetually discarded");
    await client.evaluate("window.poll()");
    assert.equal(await client.evaluate("window.calls"), 2, "polling resumes once the request completes");
    await client.evaluate(`window.resolvePreview({state:'offered',choice:null,choiceDeadline:Date.now()+3600000,bookingTitle:'Fixture kit',creditAllowed:true,cancellationTermsVersion:'v1',refund:{cardRefundPence:1000,restoredCreditPence:0},credit:{cardRefundPence:0,principalPence:1000,bonusPence:300,creditPence:1300,validDays:365}})`);
    await wait(50);
    await client.evaluate(`(() => {
      const setTimer = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => setTimer(fn, delay === 20000 || delay === 45000 ? 160 : delay, ...args);
      window.poll();
      window.resolveLatePreview = window.resolvePreview;
    })()`);
    await wait(220);
    assert.match(await client.evaluate(`document.querySelector('[role=alert]').textContent`),/couldn’t check your cancellation/i);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Check cancellation status').click()`);
    await client.evaluate(`window.resolvePreview({state:'offered',choice:null,choiceDeadline:Date.now()+3600000,bookingTitle:'Fixture kit',creditAllowed:true,cancellationTermsVersion:'v1',refund:{cardRefundPence:1000,restoredCreditPence:0},credit:{cardRefundPence:0,principalPence:1000,bonusPence:300,creditPence:1300,validDays:365}});window.resolveLatePreview({state:'settled',choice:'credit'});`);
    await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('input[type=checkbox]')`),true,'The retry restores the choices and ignores the earlier result');
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Account credit +30%')).click()`);
    await wait(50);
    await client.evaluate(`document.querySelector('input[type=checkbox]').click()`);
    await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('input[type=checkbox]').checked`),true);
    await client.evaluate(`window.poll();window.resolvePreview({state:'offered',choice:null,choiceDeadline:Date.now()+3600000,bookingTitle:'Fixture kit',creditAllowed:false,cancellationTermsVersion:'v1',refund:{cardRefundPence:1000,restoredCreditPence:0},credit:{cardRefundPence:0,principalPence:1000,bonusPence:300,creditPence:1300,validDays:365}})`);
    await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('input[type=checkbox]').checked`),false,'Eligibility changes must not transfer consent from credit to a card refund');
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Confirm refund to original card')).disabled`),true);
    await client.evaluate(`document.querySelector('input[type=checkbox]').click()`);
    await wait(50);
    await client.evaluate(`window.poll();window.currentOffer={state:'offered',choice:null,choiceDeadline:Date.now()+3600000,bookingTitle:'Fixture kit',creditAllowed:false,cancellationTermsVersion:'v1',refund:{cardRefundPence:900,restoredCreditPence:0},credit:{cardRefundPence:0,principalPence:1000,bonusPence:300,creditPence:1300,validDays:365}};window.resolvePreview(window.currentOffer)`);
    await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('input[type=checkbox]').checked`),false,'A changed refund amount requires fresh consent');
    await client.evaluate(`document.querySelector('input[type=checkbox]').click()`);
    await wait(50);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Confirm refund to original card')).click()`);
    await wait(220);
    assert.match(await client.evaluate(`document.querySelector('[role=alert]').textContent`),/couldn't confirm your choice.*check its status/i);
    await client.evaluate(`window.finishLateChoice({state:'settled',choice:'credit'})`);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent.includes('Confirm refund to original card'))`),false,'An ambiguous submission cannot be immediately resubmitted');
    await client.evaluate(`window.poll();window.resolvePreview(window.currentOffer)`);
    await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('input[type=checkbox]')?.checked`),false,'The same unclaimed offer requires fresh confirmation after an uncertain submission');
    await client.evaluate(`window.poll();window.resolvePreview({state:'settled',choice:'refund',choiceDeadline:Date.now()+3600000,bookingTitle:'Fixture kit',creditAllowed:true,cancellationTermsVersion:'v1',refund:{cardRefundPence:1000,restoredCreditPence:0},credit:{cardRefundPence:0,principalPence:1000,bonusPence:300,creditPence:1300,validDays:365}})`);
    await wait(50);
    assert.match(await client.evaluate('document.body.textContent'),/Settlement confirmed/,'A later status check recovers the recorded outcome');
    await client.evaluate(`location.hash='offer=fixture&proof=replacement';`);
    for(let i=0;i<80&&await client.evaluate(`document.body.textContent.includes('Fixture kit')`);i++)await wait(30);
    await client.evaluate(`window.resolvePreview(window.currentOffer)`);
    for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('input[type=checkbox]')`);i++)await wait(30);
    await client.evaluate(`document.querySelector('input[type=checkbox]').click()`);
    await wait(35);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm refund to original card')).click()`);
    await wait(220);
    await client.evaluate(`window.poll();window.resolveUnchosen=window.resolvePreview;window.finishLateChoice({state:'chosen',choice:'refund'});`);
    for(let i=0;i<80&&!await client.evaluate(`document.body.textContent.includes('Your choice is saved')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.textContent'),/Your choice is saved/,'The original late receipt confirms the chosen settlement');
    await client.evaluate(`window.resolveUnchosen(window.currentOffer)`);
    await wait(60);
    assert.equal(await client.evaluate(`!!document.querySelector('input[type=checkbox]')`),false,'A status response started before confirmation cannot restore the choices');
    assert.equal(await client.evaluate(`!!document.querySelector('[role=alert]')`),false);
    await client.evaluate(`location.hash='offer=fixture&proof=third';`);
    for(let i=0;i<80&&await client.evaluate(`document.body.textContent.includes('Fixture kit')`);i++)await wait(30);
    await client.evaluate(`window.resolvePreview(window.currentOffer)`);
    for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('input[type=checkbox]')`);i++)await wait(30);
    await client.evaluate(`document.querySelector('input[type=checkbox]').click()`);
    await wait(35);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Confirm refund to original card')).click();window.finishThirdChoice=window.finishLateChoice;location.hash='offer=fixture&proof=fourth';`);
    for(let i=0;i<80&&await client.evaluate(`document.body.textContent.includes('Fixture kit')`);i++)await wait(30);
    await client.evaluate(`window.resolvePreview(window.currentOffer);window.finishThirdChoice({state:'settled',choice:'refund'});`);
    for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('input[type=checkbox]')`);i++)await wait(30);
    assert.equal(await client.evaluate(`!!document.querySelector('input[type=checkbox]')`),true,'An older proof for the same offer cannot confirm the newly opened link');
    assert.doesNotMatch(await client.evaluate('document.body.textContent'),/Settlement confirmed/);
    console.log("PASS slow cancellation preview remains visible and polling resumes.");
  } finally {
    if (client) client.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; } server.close(); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
