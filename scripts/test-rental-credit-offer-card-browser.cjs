const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, "..");
  const entry = `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{RentalCreditOffer}from'./src/components/rentals/RentalCreditOffer';function Fixture(){const[,setRevision]=useState(0);window.refreshOffer=()=>setRevision(value=>value+1);return <RentalCreditOffer token="fixture-renter" offerId="fixture-offer" onReply={()=>window.helpRequests=(window.helpRequests??0)+1}/>}createRoot(document.getElementById('root')).render(<Fixture/>);`;
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, outdir: "fixture", platform: "browser", format: "iife", jsx: "automatic", loader: { ".css": "local-css" },
    plugins: [{ name: "credit-offer-fixture", setup(build) {
      build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/lib\/pricing|\.\.\/\.\.\/shared\/rentalSecurity)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "js", contents:
        args.path === "convex/react" ? `export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{args}])=>[key,location.search.includes("stalled")&&(args.readAttempt||0)<2?undefined:window.offer]));` :
        args.path === "@cvx/_generated/api" ? `const path=a=>new Proxy({}, {get:(_,b)=>a+'.'+String(b)});export const api=new Proxy({}, {get:(_,a)=>path(String(a))});` :
        args.path === "@/lib/pricing" ? `export const formatGbp=value=>'£'+value.toFixed(2);` :
        `export const isSetupIntentSecurityPolicy=version=>['2026-11-setup-intent-v1','2026-11-immediate-claim-v2','2026-11-immediate-claim-v3'].includes(version);`
      }));
    }}],
  });
  const js = bundle.outputFiles.find(file => file.path.endsWith(".js")).text;
  const componentCss = bundle.outputFiles.find(file => file.path.endsWith(".css")).text;
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(root, "public", request.url))); }
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(js); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css"), "utf8") + "\n" + css.css + "\n" + componentCss + '\nbody{font-family:Inter,"Inter Fallback",sans-serif!important}'); }
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;padding:8px;background:#141616;color:#eee;font:14px Arial"><div id="root"></div><script>if(location.search.includes("stalled")){const realTimeout=window.setTimeout;window.setTimeout=(fn,delay,...args)=>realTimeout(fn,delay===15000?250:delay,...args)};window.events=[];window.addEventListener('dbc:open-rental-cancellation',event=>window.events.push(event.detail));window.offer={status:'open',eligible:true,enabled:true,bookingId:'fixture-booking',amountPence:2500,serverNow:Date.now(),expiresAt:Date.now()+3600000,securityPolicyVersion:new URLSearchParams(location.search).get('policy')||'2026-11-setup-intent-v1'}</script><script src="/bundle.js"></script>`);
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-credit-offer-card-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore" });
  let client;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${profile}/DevToolsActivePort`, "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port, "Headless Chrome exposes its local inspection port");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"rental-credit-offer\\\"]')"); attempt++) await wait(50);
    const mobile = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-credit-offer"]'),button=card?.querySelector('[data-testid="rental-credit-offer-request-review"]');return{viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,card:card?.getBoundingClientRect().toJSON(),buttonHeight:button?.getBoundingClientRect().height,copy:card?.innerText,disabled:button?.disabled}})()`);
    await client.evaluate(`document.fonts.ready`);
    assert.equal(await client.evaluate(`location.pathname`), "/", "the local credit offer fixture route is loaded");
    assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="rental-credit-offer"]')).fontFamily`), /Inter/, "the card uses the site sans role");
    assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`), true, "the vendored site font is loaded");
    let fullSize = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
    fs.writeFileSync("/tmp/dbc-credit-offer-mobile-full.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png",captureBeyondViewport:true,clip:{x:0,y:0,width:320,height:Math.ceil(fullSize.height),scale:1}})).data,"base64"));
    assert(mobile.documentWidth <= 320 && mobile.card?.right <= 320, `The account-credit choice fits a 320px phone: ${JSON.stringify(mobile)}`);
    assert(mobile.buttonHeight >= 44, `The review action is touch sized: ${JSON.stringify(mobile)}`);
    assert(/proposed cancellation credit/i.test(mobile.copy) && mobile.copy.includes("£25.00") && mobile.copy.includes("Saved-card terms still apply") && mobile.copy.includes("Your rental stays booked and no credit is issued until the team processes it"), mobile.copy);
    assert.match(mobile.copy, /Any existing security payment or hold is checked separately/, "The offer does not assume a saved-card rental has no existing security payment");
    assert.doesNotMatch(mobile.copy, /No deposit or card hold was collected/, "The saved-card policy alone is not evidence about historical payments");
    assert.match(mobile.copy, /Offer expires .* London time\./, "The renter sees when this offer expires in the rental time zone");
    assert.equal(mobile.disabled, false, "A review request must be available without implying acceptance");
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="rental-credit-offer"] svg[viewBox="0 0 100 100"]')).animationName`),'none','decorative aperture respects reduced motion');
    await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    fs.writeFileSync("/tmp/dbc-rental-credit-offer-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await wait(50);
    fullSize = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
    fs.writeFileSync("/tmp/dbc-credit-offer-desktop-full.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png",captureBeyondViewport:true,clip:{x:0,y:0,width:1440,height:Math.ceil(fullSize.height),scale:1}})).data,"base64"));
    assert(await client.evaluate('document.documentElement.scrollWidth<=innerWidth'),'desktop card fits the viewport');
    fs.writeFileSync('/tmp/dbc-rental-credit-offer-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="rental-credit-offer-request-review"]');return document.activeElement===button&&button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'review action has visible keyboard focus');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
    await wait(50);
    assert.deepEqual(await client.evaluate("window.events[0]"), { bookingId: "fixture-booking", offerId: "fixture-offer", proposedCreditPence: 2500 });
    const recoveryStatus = '[data-testid="rental-credit-offer"] [role="status"]';
    assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(recoveryStatus)})?.textContent || ""`), /couldn’t open.*try again/i,
      'A form that cannot open gives the renter a recovery message');
    await client.evaluate(`
      window.addEventListener('dbc:open-rental-cancellation', event => event.preventDefault(), { once: true });
      document.querySelector('[data-testid="rental-credit-offer-request-review"]').click();
    `);
    await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(recoveryStatus)})`), false,
      'The same review action clears the warning when the form opens');

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?policy=2026-10-saved-card-v1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"rental-credit-offer\\\"]')"); attempt++) await wait(50);
    const oldTerms = await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer"]').innerText`);
    assert.doesNotMatch(oldTerms, /includes the remaining security payment|released on approval/i);
    assert.match(oldTerms, /security payment or card hold is checked separately during cancellation/);
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    for (const state of [{name:'complete',offer:{status:'accepted',processing:false},copy:/rental was cancelled and credit was issued to your account/i},{name:'processing',offer:{status:'open',processing:true},copy:/being processed/i},{name:'unavailable',offer:{status:'open',processing:false,enabled:false},copy:/no longer available/i}]) {
      await client.evaluate(`Object.assign(window.offer,${JSON.stringify(state.offer)});window.refreshOffer()`);await wait(70);
      const status = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-credit-offer-${state.name}"]'),box=card?.getBoundingClientRect();return{text:card?.innerText,role:card?.querySelector('[role=status]')?.getAttribute('role'),fits:!!card&&card.scrollWidth<=card.clientWidth+1&&box.right<=innerWidth,actions:card?.querySelectorAll('button,a,input').length,amount:card?.innerText.includes('£25.00')}})()`);
      assert.match(status.text,state.copy);assert.equal(status.role,'status');assert(status.fits&&!status.amount,`The ${state.name} state fits without a stale amount: ${JSON.stringify(status)}`);
      assert.equal(status.actions, state.name === "unavailable" ? 1 : 0, "Only an unavailable offer needs a recovery action");
      if(state.name==='processing')fs.writeFileSync('/tmp/dbc-credit-offer-processing-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await client.evaluate(`Object.assign(window.offer,{enabled:true,amountPence:0});window.refreshOffer()`);
    await wait(70);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-credit-offer-request-review"]')`),false,'A missing credit amount has no review action');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer-unavailable"]')?.textContent`),/no longer available/i);
    const helpSelector = '[data-testid="rental-credit-offer-unavailable"] button';
    const assertChatRecovery = async () => {
      const help = await client.evaluate(`(() => { const button = document.querySelector(${JSON.stringify(helpSelector)}); return { label: button?.textContent, height: button?.getBoundingClientRect().height }; })()`);
      assert.equal(help.label, "Message the team");
      assert(help.height >= 44, "The chat recovery action is touch sized");
      await client.evaluate(`document.querySelector(${JSON.stringify(helpSelector)}).click()`);
      assert.equal(await client.evaluate("window.events.length"), 0, "No stale offer opens the cancellation form");
    };
    await assertChatRecovery();
    assert.equal(await client.evaluate("window.helpRequests"), 1);
    fs.writeFileSync("/tmp/dbc-credit-offer-unavailable-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.evaluate("Object.assign(window.offer,{enabled:true,amountPence:2500,expiresAt:window.offer.serverNow-1000});window.refreshOffer()");
    await wait(70);
    await assertChatRecovery();
    assert.equal(await client.evaluate("window.helpRequests"), 2, "An expired offer also returns the renter to the chat");
    for (const width of [320,1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:700,deviceScaleFactor:1,mobile:width<768});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?stalled`});
      const retryButton='[data-testid="rental-credit-offer-read-error"] button';
      for(let i=0;i<60&&!await client.evaluate(`document.querySelector('${retryButton}')?.textContent==='Retry credit check'`);i++)await wait(30);
      await client.evaluate(`const retry=document.querySelector('${retryButton}');retry.focus();retry.click()`);await wait(60);
      assert.equal(await client.evaluate('document.activeElement?.textContent'),'Checking credit offer…','A pending reread keeps keyboard focus');
      assert.equal(await client.evaluate('document.activeElement?.getAttribute("aria-disabled")'),'true');
      for(let i=0;i<60&&!await client.evaluate(`document.querySelector('${retryButton}')?.textContent==='Retry credit check'`);i++)await wait(30);
      assert.equal(await client.evaluate('document.activeElement?.textContent'),'Retry credit check','A second stalled read returns to the same retry control');
      await client.evaluate('document.activeElement.click()');
      for(let i=0;i<60&&!await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer"] h3')===document.activeElement`);i++)await wait(30);
      assert.equal(await client.evaluate('document.activeElement?.textContent'),'Proposed cancellation credit','A restored quote receives focus at its heading');
      assert.equal(await client.evaluate('window.events.length'),0,'A read retry cannot open or submit cancellation');
    }
    console.log("PASS renter credit offer card: booking-bound review and chat recovery for unavailable or expired offers.");
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    server.close();
    await wait(100);
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
