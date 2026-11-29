const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path"), { spawn } = require("node:child_process");
const esbuild = require("esbuild"), postcss = require("postcss");
const source = fs.readFileSync("scripts/test-membership-browser.cjs", "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {BookingReview} from './src/components/account/BookingReview';createRoot(document.getElementById('root')).render(<main style={{padding:16}}><BookingReview inline token="fixture-renter" bookingId="fixture-rental"/></main>);`, resolveDir: process.cwd(), loader: "jsx" }, alias: { "@": path.join(process.cwd(), "src") }, bundle: true, write: false, plugins: [{ name: "fixture", setup(build) {
    build.onResolve({ filter: /^convex\/react$|_generated\/api$/ }, args => ({ path: args.path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "jsx", contents: args.path === "convex/react" ? `export const useQuery=()=>({eligible:true,reviewed:false,encoreEligible:false});export const useAction=()=>async()=>{};export const useMutation=()=>async args=>{window.calls.push(args)};` : `export const api={reviewInvitations:{eligibility:'eligibility'},reviewActions:{checkEligibility:'check'},reviews:{submitNative:'submit'}};` }));
  } }] });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css", "utf8"), { from: path.resolve("src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(process.cwd(), "public", request.url))); }
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync("src/app/fonts.css", "utf8") + "\n" + css.css + '\nbody{font-family:Inter,"Inter Fallback",sans-serif}'); }
    response.setHeader("content-type", "text/html"); response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#111;color:white"><div id="root"></div><script>window.calls=[]</script><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-inline-review-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${temporary}`], { stdio: "ignore" });
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${temporary}/DevToolsActivePort`, "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd("Page.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=rental-review-form]")'); attempt++) await wait(100);
    await client.evaluate(`document.fonts.ready`);
    assert.equal(await client.evaluate(`location.pathname`), "/", "explicit local review fixture route");
    assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="rental-review-form"]')).fontFamily`), /Inter/, "the review uses the site sans role");
    assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`), true, "vendored site font loaded");
    assert(parseFloat(await client.evaluate(`getComputedStyle(document.querySelector('[aria-label="Your rental review"]')).fontSize`)) >= 16, "review typing avoids iOS focus zoom");
    let fullSize = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
    fs.writeFileSync("/tmp/dbc-inline-review-mobile-full.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png",captureBeyondViewport:true,clip:{x:0,y:0,width:320,height:Math.ceil(fullSize.height),scale:1}})).data,"base64"));
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=review-eye-glyph]")'), true);
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-review-form]").textContent'), /may count toward Encore.*Every rating counts/, "The form discloses possible Encore progress for every rating");
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-review-form] input[type=checkbox]").checked'), false, "Public profile-photo sharing is optional and off by default");
    assert.equal(await client.evaluate('document.querySelectorAll("[aria-label=\\"Rental rating\\"] button").length'), 5);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('[aria-label="Rental rating"] button')].every(button=>{const rect=button.getBoundingClientRect();return rect.width>=44&&rect.height>=44})`), true, 'Every rating has a phone-friendly touch target');
    assert.equal(await client.evaluate(`[...document.querySelectorAll('[data-testid="rental-review-form"] button')].find(button=>button.textContent.includes('Submit review')).disabled`), true);
    const actionLayout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-review-form"]'),button=[...card.querySelectorAll('button')].find(element=>element.textContent.includes('Submit review')),cardBox=card.getBoundingClientRect(),buttonBox=button.getBoundingClientRect();return{height:buttonBox.height,left:buttonBox.left,right:buttonBox.right,cardLeft:cardBox.left,cardRight:cardBox.right,copy:card.innerText}})()`);
    assert(actionLayout.height>=44&&actionLayout.left>=actionLayout.cardLeft&&actionLayout.right<=actionLayout.cardRight&&actionLayout.right-actionLayout.left>=actionLayout.cardRight-actionLayout.cardLeft-36,`Review action is full-width, touch-sized and contained: ${JSON.stringify(actionLayout)}`);
    assert.match(actionLayout.copy,/name and review may appear publicly.*photo is optional/i,'The compact design retains publication and optional-photo disclosure');
    const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-inline-review-320.png", Buffer.from(screenshot.data, "base64"));
    for (const width of [390, 430]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: true }); await wait(120);
      const responsive = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-review-form"]'),box=card.getBoundingClientRect(),stars=[...card.querySelectorAll('[aria-label="Rental rating"] button')].map(button=>{const r=button.getBoundingClientRect();return{width:r.width,height:r.height,left:r.left,right:r.right}}),input=card.querySelector('textarea').getBoundingClientRect();return{overflow:document.documentElement.scrollWidth>innerWidth,card:{left:box.left,right:box.right,width:box.width},stars,input:{left:input.left,right:input.right,width:input.width}}})()`);
      assert.equal(responsive.overflow, false, `Review form has no overflow at ${width}px`);
      assert(responsive.card.left >= 0 && responsive.card.right <= width && responsive.input.left >= 0 && responsive.input.right <= width, `Form and input fit within ${width}px: ${JSON.stringify(responsive)}`);
      assert(responsive.stars.every(target => target.width >= 44 && target.height >= 44 && target.left >= 0 && target.right <= width), `Star targets remain reachable at ${width}px`);
      const responsiveImage = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(`/tmp/dbc-inline-review-${width}.png`, Buffer.from(responsiveImage.data, "base64"));
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1024, height: 1000, deviceScaleFactor: 1, mobile: false }); await wait(120);
    fullSize = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
    fs.writeFileSync("/tmp/dbc-inline-review-desktop-full.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png",captureBeyondViewport:true,clip:{x:0,y:0,width:1024,height:Math.ceil(fullSize.height),scale:1}})).data,"base64"));
    const desktop = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-review-form"]'),box=card.getBoundingClientRect();return{overflow:document.documentElement.scrollWidth>innerWidth,left:box.left,right:box.right,width:box.width}})()`);
    assert.equal(desktop.overflow,false,'Desktop review has no horizontal overflow');
    assert(desktop.left>=0 && desktop.right<=1024,'Desktop review stays inside the viewport');
    assert(desktop.width >= 700,'The inline review can use the available desktop chat width');
    const desktopImage=await client.cmd("Page.captureScreenshot",{format:"png"}); fs.writeFileSync("/tmp/dbc-inline-review-desktop.png",Buffer.from(desktopImage.data,"base64"));
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await client.evaluate('getComputedStyle(document.querySelector("[data-testid=review-orbit]")).animationName'),'none','The decorative orbit stops for reduced motion');
    await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true }); await wait(120);
    await client.evaluate(`document.querySelector('[aria-label="4 stars"]').click();(()=>{const input=document.querySelector('[aria-label="Your rental review"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'x'.repeat(2000));input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your rental review"]').value.length`), 2000, 'The full allowed review length remains editable on a phone');
    assert.equal(await client.evaluate("document.documentElement.scrollWidth > innerWidth"), false, 'Long review text does not widen the page');
    const longText = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-inline-review-long-320.png", Buffer.from(longText.data, "base64"));
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Your rental review"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Great gear and helpful service.');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] input[type="checkbox"]').click()`); await wait(40);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="4 stars"]').getAttribute('aria-pressed')`), "true");
    assert.equal(await client.evaluate("document.documentElement.scrollWidth > innerWidth"), false);
    const filled = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-inline-review-filled-320.png", Buffer.from(filled.data, "base64"));
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Submit review')).click()`); await wait(80);
    assert.deepEqual(await client.evaluate("window.calls"), [{ token: "fixture-renter", bookingId: "fixture-rental", rating: 4, text: "Great gear and helpful service.", showProfilePhoto: true }]);
    assert.match(await client.evaluate("document.body.textContent"), /Review received\. It will appear after a team review/);
    console.log("PASS inline review: eye, rating, text, selected rental and submitted state at 320px; synthetic data only.");
  } finally { if (client) client.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; } server.close(); await wait(200); await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
