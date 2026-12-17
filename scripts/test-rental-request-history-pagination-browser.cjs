const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {RentalRequestHistory} from './src/components/rentals/RentalRequestHistory';createRoot(document.getElementById('root')).render(<RentalRequestHistory token="admin-token" bookingId="booking-1" admin/>);`;
  const bundle = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, outdir: path.join(root, ".tmp-request-pagination-test"), platform: "browser", format: "iife", jsx: "automatic", plugins: [{ name: "fixtures", setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/lib\/cancellationPolicy|@\/lib\/renterFacingError|\.\/RentalRequestApply)$/ }, args => ({ path: args.path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
      if (args.path === "convex/react") return { loader: "jsx", resolveDir: root, contents: `import {useState} from 'react';export const useQuery=()=>({ready:true,any:false,dates:false,cancel:false,handover:false});export const useMutation=()=>async args=>{window.decisionCalls.push(args);return await new Promise(resolve=>{window.finishDecision=resolve})};export const useAction=()=>async()=>{};export function usePaginatedQuery(ref,args){const[more,setMore]=useState(false);if(location.search.includes('stall')&&!args.readAttempt)return {results:[],status:'LoadingFirstPage',loadMore:()=>{}};return {results:more?[{_id:'extension',kind:'extension',status:'pending',detail:'Extension',createdAt:0},{_id:'older',kind:'refund',status:'pending',detail:'Please review my refund',createdAt:0},{_id:'legacy-cancel',kind:'cancel',status:'pending',detail:'Legacy cancellation',createdAt:0,cancellationKindAtRequest:'full_refund',cancellationTermsVersion:'legacy'},{_id:'current-cancel',kind:'cancel',status:'pending',detail:'Current cancellation',createdAt:0,cancellationKindAtRequest:'full_refund',cancellationTermsVersion:'current'},{_id:'invalid-dates',kind:'dates',status:'pending',detail:'Please change my dates',createdAt:0,requestedStart:9000000000000000,requestedEnd:9000000000000000,requestedSnapshot:'saved'},...['reschedule','handover','cancellation'].map((operation,index)=>({_id:operation,kind:['dates','handover','cancel'][index],status:'approved',detail:operation,createdAt:0,execution:{status:'processing',operation}}))]:[{_id:'extension',kind:'extension',status:'pending',detail:'Extension',createdAt:0}],status:more?'Exhausted':'CanLoadMore',loadMore:()=>{window.loads++;setMore(true)}}}` };
      if (args.path.endsWith("_generated/api")) return { loader: "js", contents: `export const api={rentalRequests:{list:'list',blockingActions:'blockers',review:'review',approveAndApply:'apply'}};` };
      if (args.path.endsWith("cancellationPolicy")) return { loader: "js", contents: `export const cancellationTimingBasis=()=>'';export const isNoRefundWithin48HoursCancellationVersion=version=>version==='current';` };
      if (args.path.endsWith("renterFacingError")) return { loader: "js", contents: `export const renterFacingError=(_,fallback)=>fallback;` };
      return { loader: "jsx", resolveDir: root, contents: `import React from 'react';export const RentalRequestApply=()=>null;` };
    });
  } }] });
  const javascript = bundle.outputFiles.find(file => file.path.endsWith(".js")).text;
  const css = bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text || "";
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(javascript); }
    response.setHeader("content-type", "text/html"); response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#111;color:white;font:14px system-ui}${css}</style><div id="root"></div><script>window.loads=0;window.decisionCalls=[]</script><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-request-pagination-"));
  let chromeError = "";
  const chrome = spawn(process.env.CHROME_BIN || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${directory}`], { stdio: ["ignore", "ignore", "pipe"] });
  chrome.stderr.setEncoding("utf8"); chrome.stderr.on("data", chunk => { chromeError = (chromeError + chunk).slice(-4000); });
  let client;
  try {
    let port;
    for (let attempt = 0; !port && attempt < 300 && chrome.exitCode === null; attempt++) { try { port = fs.readFileSync(path.join(directory, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { await wait(100); } }
    assert(port, `Chrome did not publish its DevTools port within 30 seconds${chromeError ? `: ${chromeError}` : ""}`); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect();
    await client.cmd("Page.enable"); await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('section[aria-label="Review customer requests"]')`); attempt++) await wait(50);
    assert.match(await client.evaluate(`document.body.textContent`), /Earlier requests may be available/);
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`), true);
    assert(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Show earlier requests')).getBoundingClientRect().height >= 44`), "pagination has a touch-sized target");
    fs.writeFileSync("/tmp/dbc-request-pagination-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Show earlier requests')).click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="approve-request-refund-older"]')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`window.loads`), 1);
    await client.evaluate(`document.querySelector('[data-testid="approve-request-cancel-legacy-cancel"]').click()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="approve-request-submit-cancel"]').textContent`), 'Approve & process cancellation', 'Legacy full-refund terms do not require a choice the renter was never offered');
    await client.evaluate(`document.querySelector('[data-testid="approve-request-submit-cancel"]').closest('form').querySelector('button[type="button"]').click()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="approve-request-cancel-current-cancel"]').disabled`), true, 'A cancellation missing its settlement choice cannot misleadingly be approved');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="approve-request-cancel-current-cancel"]').closest('article').textContent`), /choice is missing/i);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="approve-request-dates-invalid-dates"]').disabled`), true, 'Invalid saved date proposals cannot be approved');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="approve-request-dates-invalid-dates"]').closest('article').textContent`), /date request is incomplete/i);
    assert.match(await client.evaluate(`document.body.textContent`), /Please review my refund/);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="approve-request-refund-older"]').textContent`), "Review refund request");
    await client.evaluate(`document.querySelector('[data-testid="approve-request-refund-older"]').click()`);
    assert(await client.evaluate(`!!document.querySelector('[data-testid="approve-request-submit-refund"]')`), "Preparing approval opens the decision form");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="approve-request-refund-older"]')`), false, "Opening a decision hides duplicate review actions");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="approve-request-submit-refund"]').textContent`), "Record approval only · no refund sent");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="approve-request-submit-refund"]').closest('article').textContent`), /does not issue money/);
    const decisionLayout = await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="approve-request-submit-refund"]').closest('form'),field=form.querySelector('textarea'),parent=form.getBoundingClientRect(),bounds=field.getBoundingClientRect();return {pageWidth:document.documentElement.scrollWidth,fieldLeft:bounds.left,fieldRight:bounds.right,parentLeft:parent.left,parentRight:parent.right}})()`);
    fs.writeFileSync('/tmp/dbc-request-decision-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert(decisionLayout.pageWidth<=320&&decisionLayout.fieldLeft>=decisionLayout.parentLeft&&decisionLayout.fieldRight<=decisionLayout.parentRight+1,`Decision input fits its form on mobile: ${JSON.stringify(decisionLayout)}`);
    await client.evaluate(`document.querySelector('[data-testid="approve-request-submit-refund"]').closest('form').querySelector('button[type="button"]').click()`);
    assert(await client.evaluate(`!!document.querySelector('[data-testid="approve-request-refund-older"]')`), "Going back restores the request actions");
    const historyRegion=await client.evaluate(`(()=>{const history=document.querySelector('[aria-label="Request history, scroll for more"]');return{role:history?.getAttribute('role'),tabIndex:history?.tabIndex,scrollable:history?.scrollHeight>history?.clientHeight}})()`);assert(historyRegion.role==='region'&&historyRegion.tabIndex===0&&historyRegion.scrollable,`Long request history is a named keyboard-scrollable region: ${JSON.stringify(historyRegion)}`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});assert(await client.evaluate(`(()=>{const history=document.querySelector('[aria-label="Request history, scroll for more"]');history.focus();return history.matches(':focus-visible')&&getComputedStyle(history).outlineStyle!=='none'})()`),'Request history shows keyboard focus');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});await wait(150);assert(await client.evaluate(`document.querySelector('[aria-label="Request history, scroll for more"]').scrollTop>0`),'Arrow keys scroll request history');
    fs.writeFileSync('/tmp/dbc-request-history-keyboard-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});await wait(50);fs.writeFileSync('/tmp/dbc-request-history-keyboard-1280.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
    const requestLayout = await client.evaluate(`(()=>{const root=document.querySelector('section[aria-label="Review customer requests"]'),card=document.querySelector('[data-testid="approve-request-refund-older"]').closest('article'),button=card.querySelector('button'),bounds=card.getBoundingClientRect(),action=button.getBoundingClientRect();return{pageWidth:document.documentElement.scrollWidth,rootFits:root.scrollWidth<=root.clientWidth+1,cardFits:card.scrollWidth<=card.clientWidth+1,actionHeight:action.height,actionLeft:action.left,actionRight:action.right,cardLeft:bounds.left,cardRight:bounds.right}})()`);
    assert(requestLayout.pageWidth<=320&&requestLayout.rootFits&&requestLayout.cardFits&&requestLayout.actionHeight>=44&&requestLayout.actionLeft>=requestLayout.cardLeft&&requestLayout.actionRight<=requestLayout.cardRight,`Request actions remain contained and touch-sized: ${JSON.stringify(requestLayout)}`);
    fs.writeFileSync('/tmp/dbc-request-history-expanded-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    const text = await client.evaluate(`document.body.textContent`);
    assert.match(text, /Date unavailable/, 'Invalid request dates are labelled instead of displayed as 1970');
    assert.match(text, /collection date unavailable → return date unavailable/, 'Malformed saved proposals do not crash the entire request history');
    assert.doesNotMatch(text, /1970|Invalid Date/, 'Epoch placeholders never look like real request dates');
    assert.match(text, /The date change is processing/);
    assert.match(text, /The pickup or return time change is processing/);
    assert.equal((text.match(/Cancellation and settlement are processing/g) || []).length, 1, "only cancellation displays cancellation settlement");
    const saveRefund = `document.querySelector('[data-testid="approve-request-submit-refund"]')`;
    await client.evaluate(`(()=>{
      document.querySelector('[data-testid="approve-request-refund-older"]').click();
      const set=window.setTimeout;
      window.setTimeout=(callback,delay,...args)=>set(callback,delay===45000&&window.decisionCalls.length===1?150:delay,...args);
    })()`);
    await client.evaluate(`(()=>{
      const field=(${saveRefund}).closest('form').querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Review the original item payment.');
      field.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await client.evaluate(`(${saveRefund}).click()`);
    for(let i=0;i<60&&!await client.evaluate(`(${saveRefund})?.disabled===false`);i++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('section[aria-label="Review customer requests"]').textContent`),/couldn’t confirm the decision/i);
    assert.equal(await client.evaluate(`(${saveRefund}).closest('form').querySelector('textarea').value`),'Review the original item payment.');
    await client.evaluate(`window.finishDecision({ok:true,status:'approved',messageId:'old'});(${saveRefund}).click()`);
    assert.equal(await client.evaluate(`window.decisionCalls.length`),2);
    assert.deepEqual(...await client.evaluate('window.decisionCalls'));
    await client.evaluate(`window.finishDecision({ok:true,status:'approved',messageId:'current'})`);
    for(let i=0;i<60&&await client.evaluate(`!!(${saveRefund})`);i++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('section[aria-label="Review customer requests"]').textContent`),/Decision saved and shared/);
    const install=await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`if(location.search.includes("stall")){const timer=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?100:ms,...args)}`});
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?stall`});
    for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-request-history-read-error"] button')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.innerText'),/request history took too long to load/i);
    await client.evaluate(`{const button=document.querySelector('[data-testid="rental-request-history-read-error"] button');button.focus();button.click()}`);
    for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-customer-requests"]')`);i++)await wait(30);
    assert.equal(await client.evaluate(`document.activeElement?.textContent`),"Customer requests");
    assert.equal(await client.evaluate('window.decisionCalls.length'),0);
    await client.cmd("Page.removeScriptToEvaluateOnNewDocument",{identifier:install.identifier});
    console.log("PASS admin filtered request history keeps pagination reachable and older actions visible; synthetic browser fixture.");
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    await new Promise(resolve => server.close(resolve)); await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
