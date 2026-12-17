const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path"), { spawn } = require("node:child_process");
const esbuild = require("esbuild"), postcss = require("postcss");
const source = fs.readFileSync("scripts/test-membership-browser.cjs", "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {HumanHandoffOffer} from './src/components/rentals/HumanHandoffOffer';createRoot(document.getElementById('root')).render(<main style={{padding:16,maxWidth:360}}><HumanHandoffOffer onRequest={()=>{window.calls++;return new Promise((resolve,reject)=>{window.finish=resolve;window.fail=reject})}}/></main>);`, resolveDir: process.cwd(), loader: "jsx" }, bundle: true, write: false });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css", "utf8"), { from: path.resolve("src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(process.cwd(), "public", request.url))); }
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync("src/app/fonts.css", "utf8")+"\n"+css.css+'\nbody{font-family:Inter,"Inter Fallback",sans-serif}'); }
    response.setHeader("content-type", "text/html"); response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#111;color:white"><div id="root"></div><script>window.calls=0</script><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-handoff-offer-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${temporary}`], { stdio: "ignore" });
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${temporary}/DevToolsActivePort`, "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd("Page.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=human-handoff-offer]")'); attempt++) await wait(100);
    await client.evaluate(`document.fonts.ready`);assert.equal(await client.evaluate(`location.pathname`),"/","explicit local handoff fixture route");assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="human-handoff-offer"]')).fontFamily`),/Inter/,"site sans role");assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`),true,"vendored Inter loaded");
    assert.equal(await client.evaluate('window.calls'), 0);
    assert.match(await client.evaluate('document.body.innerText'),/Gaffer pauses when you ask the team, and may return after four hours without a team reply/,'The offer explains both the pause and automatic return');
    assert.equal(await client.evaluate('document.documentElement.scrollWidth > innerWidth'), false);
    const actionLayout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="human-handoff-offer"]'),button=card.querySelector('button'),bounds=card.getBoundingClientRect(),action=button.getBoundingClientRect();return{fits:card.scrollWidth<=card.clientWidth+1,height:action.height,left:action.left,right:action.right,cardLeft:bounds.left,cardRight:bounds.right}})()`);
    assert(actionLayout.height>=44&&actionLayout.left>=actionLayout.cardLeft&&actionLayout.right<=actionLayout.cardRight,`Human support action is contained and touch-sized: ${JSON.stringify(actionLayout)}`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="human-handoff-offer"] button');return document.activeElement===button&&button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'Human support action has visible keyboard focus');
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert(await client.evaluate(`parseFloat(getComputedStyle(document.querySelector('[data-testid="human-handoff-offer"] button')).transitionDuration)<=0.001`),'Human support action respects reduced motion');
    await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    const image = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-human-handoff-offer-320.png", Buffer.from(image.data, "base64"));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});await wait(100);
    const desktop=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="human-handoff-offer"]'),button=card.querySelector('button'),a=card.getBoundingClientRect(),b=button.getBoundingClientRect();return {scroll:card.scrollWidth,client:card.clientWidth,right:a.right,viewport:innerWidth,buttonLeft:b.left,cardLeft:a.left,buttonRight:b.right}})()`);
    assert(desktop.right<=desktop.viewport&&desktop.buttonLeft>=desktop.cardLeft-1&&desktop.buttonRight<=desktop.right+1&&await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`),`desktop offer and button remain contained: ${JSON.stringify(desktop)}`);
    fs.writeFileSync('/tmp/dbc-human-handoff-offer-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:1,mobile:true});await wait(100);
    await client.evaluate(`document.querySelector('button').click();document.querySelector('button').click()`); await wait(80);
    assert.match(await client.evaluate('document.querySelector("button").textContent'),/Sending request/,'The pending label describes an asynchronous request');
    assert.equal(await client.evaluate('window.calls'), 1, 'Repeated clicks cannot duplicate a pending request');
    await client.evaluate(`window.fail(Error('unknown'))`); await wait(80);
    assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'), /confirm your request.*check the chat/i);
    await client.evaluate(`document.querySelector('button').click()`); await wait(80);assert.equal(await client.evaluate('window.calls'), 2);
    await client.evaluate(`window.finish({ok:true})`); await wait(80);
    assert.match(await client.evaluate('document.querySelector("[role=status]").textContent'), /Request sent\. The team can reply here/);
    assert.equal(await client.evaluate('document.querySelector("button")'), null, 'An accepted request cannot be sent twice while state catches up');
    console.log("PASS human-handoff offer: explicit request, pending lock, failure retry, accepted state and 320px layout; synthetic data only.");
  } finally { if (client) client.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; } server.close(); await wait(200); await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
