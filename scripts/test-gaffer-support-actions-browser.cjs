/** Browser regression for Contact Us Gaffer entry and renter-chat escalation actions; no messages or emails are sent. */
const fs = require("node:fs"), path = require("node:path"), http = require("node:http"), os = require("node:os"), assert = require("node:assert/strict"), { spawn } = require("node:child_process"), postcss = require("postcss");
const root = path.resolve(__dirname, ".."), entry = root + "/scripts/fixtures/gaffer-support-actions.tsx", work = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-gaffer-actions-"));
const membershipSource = fs.readFileSync(root + "/scripts/test-membership-browser.cjs", "utf8"), connect = new Function("require", membershipSource.slice(0, membershipSource.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, chrome, browser;
(async () => {
  const esbuild = require("esbuild"), site = "export const CONTACT_EMAIL='info@dbcinemarentals.com';export const CONTACT_PHONE='';";
  await esbuild.build({ entryPoints: [entry], outfile: work + "/fixture.js", bundle: true, platform: "browser", format: "iife", jsx: "automatic", tsconfig: root + "/tsconfig.json", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" }, logLevel: "silent", plugins: [{ name: "contact-actions-browser", setup(build) {
    build.onResolve({ filter: /^@\/lib\/site$/ }, () => ({ path: "site", namespace: "support-fixture" }));
    build.onLoad({ filter: /.*/, namespace: "support-fixture" }, () => ({ contents: site, loader: "js" }));
  }}] });
  const css = (await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css;
  server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") { response.setHeader("content-type", "application/javascript"); response.end(fs.readFileSync(work + "/fixture.js")); return; }
    if (request.url === "/fixture.css") { response.setHeader("content-type", "text/css"); response.end(css); return; }
    response.setHeader("content-type", "text/html"); response.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = work + "/chrome-profile", executable = process.env.DBC_CHROMIUM_PATH || "/snap/bin/chromium", port = process.env.DBC_SUPPORT_CDP_PORT || "9239";
  chrome = spawn(executable, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--disable-background-networking", "--no-first-run", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + port, "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore" });
  process.env.DBC_CDP_URL = "http://127.0.0.1:" + port;
  let endpointReady = false;
  for (let i = 0; i < 100 && !endpointReady; i++) { if (chrome.exitCode !== null) throw Error("Chromium exited before its local debugging endpoint started"); try { endpointReady = (await fetch(process.env.DBC_CDP_URL + "/json/version")).ok; } catch {} if (!endpointReady) await wait(100); }
  assert(endpointReady, "Chromium exposes its local debugging endpoint");
  browser = await connect("http://127.0.0.1:" + server.address().port); await browser.cmd("Page.enable"); await browser.cmd("Runtime.enable");
  const errors = []; browser.on(message => { if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text); });
  async function until(expression, label) { for (let i = 0; i < 100; i++) { if (await browser.evaluate(expression)) return; await wait(100); } throw Error(label + ": " + await browser.evaluate("JSON.stringify({body:document.body.innerText,root:document.querySelector('#root')?.innerHTML.slice(-800)})") + " browserErrors=" + JSON.stringify(errors)); }
  async function click(selector, label) { await until("!!document.querySelector(" + JSON.stringify(selector) + ")", label + " exists"); await browser.evaluate("document.querySelector(" + JSON.stringify(selector) + ").click()"); }
  await until("!!document.querySelector('[aria-label=\"Contact Us Gaffer entry\"]')", "Contact Us Gaffer entry renders");
  await click("[aria-label=\"Contact Us Gaffer entry\"] button", "Contact Us opens existing Gaffer chat");
  await until("window.fixture.openEvents.length===1", "Contact Us action opens Gaffer without sending a message");
  const contactOpen = await browser.evaluate("window.fixture.openEvents[0]"); assert.equal(contactOpen, "", "The Contact Us chat launcher opens the existing assistant without inventing or sending a prompt");
  await until("document.querySelectorAll('[aria-label=\"Contact Us Gaffer entry\"] button').length===6", "Contact Us quick-start actions render");
  await browser.evaluate("document.querySelectorAll('[aria-label=\"Contact Us Gaffer entry\"] button')[1].click()");
  await until("window.fixture.openEvents.length===2", "Contact Us quick-start opens chat with its selected prompt");
  assert.match(await browser.evaluate("window.fixture.openEvents[1]"), /build a kit/i, "The selected Contact Us starter carries its context into Gaffer chat");
  assert.match(await browser.evaluate("document.querySelector('[data-testid=resolved-answer]').innerText"), /£100 per day/, "A resolved answer remains visible");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=resolved-answer] a')"), null, "Resolved questions do not get an unsolicited contact handoff");
  const gafferAction = await browser.evaluate("(()=>{const root=document.querySelector('[data-testid=unresolved-contact-answer]'),link=root.querySelector('a');return {text:root.innerText,href:link?.getAttribute('href'),label:link?.innerText,className:link?.className,rawUrlVisible:root.innerText.includes('dbcinemarentals.com/contact')}})()");
  assert.equal(gafferAction.href, "/contact", "Gaffer contact escalation routes to the site's contact form"); assert.equal(gafferAction.label, "Open contact form", "A pasted Gaffer URL is replaced with a clear button label"); assert.match(gafferAction.className, /inline-flex/, "The Gaffer contact link is presented as a button, not bare text"); assert.equal(gafferAction.rawUrlVisible, false, "The raw contact URL is never shown in the Gaffer message"); assert(await browser.evaluate("!!document.querySelector('[data-testid=unresolved-contact-answer] a svg[aria-hidden=true]')"),"The button includes a decorative SVG glyph");
  const rentalAction = await browser.evaluate("(()=>{const root=document.querySelector('[data-testid=rental-chat-contact-answer]'),link=root.querySelector('a');return {text:root.innerText,href:link?.href,label:link?.innerText,className:link?.className,rawUrlVisible:root.innerText.includes('dbcinemarentals.com/contact')}})()");
  const rentalTarget = new URL(rentalAction.href);
  assert.equal(rentalTarget.pathname.replace(/\/$/, ""), "/contact", "Rental-chat escalation reaches the site's contact form"); assert.equal(rentalAction.label, "Open contact form", "Rental chat renders the same labelled contact action"); assert.match(rentalAction.className, /inline-flex/, "Rental-chat contact action is visibly clickable"); assert.equal(rentalAction.rawUrlVisible, false, "Rental chat never leaves a pasted bare URL");
  for (const [surface, width, height, mobile] of [["mobile-320", 320, 1000, true], ["mobile-390", 390, 1000, true], ["tablet-768", 768, 1000, true], ["desktop-1280", 1280, 1000, false], ["desktop-1440", 1440, 1000, false]]) {
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    const layout = await browser.evaluate("(()=>{const card=document.querySelector('[data-testid=human-handoff-offer]'),button=card?.querySelector('button'),rect=card?.getBoundingClientRect(),buttonRect=button?.getBoundingClientRect();return {viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,actions:['unresolved-contact-answer','rental-chat-contact-answer'].map(id=>{const root=document.querySelector('[data-testid='+id+']'),link=root.querySelector('a'),rect=link.getBoundingClientRect();return {text:link.innerText,visible:rect.width>0&&rect.height>0,className:link.className,left:rect.left,right:rect.right}}),handoff:{visible:!!card&&rect.width>0&&rect.height>0,left:rect?.left,right:rect?.right,buttonWidth:buttonRect?.width,buttonText:button?.innerText,text:card?.innerText}}})()");
    assert(layout.scrollWidth <= layout.viewport, `${surface} chat has horizontal overflow: ${JSON.stringify(layout)}`);
    assert.equal(layout.handoff.visible, true, `${surface} human handoff card is visible`);
    assert(layout.handoff.left >= 0 && layout.handoff.right <= layout.viewport, `${surface} human handoff stays in the viewport: ${JSON.stringify(layout.handoff)}`);
    assert(layout.handoff.buttonWidth >= 44, `${surface} handoff action meets the minimum touch size`);
    assert.match(layout.handoff.text, /ask the team to reply/i, `${surface} card explains the next step plainly`);
    assert.match(layout.handoff.text, /Gaffer pauses.*may return after four hours without a team reply/i, `${surface} card explains the four-hour fallback`);
    for (const action of layout.actions) {
      assert.equal(action.visible, true, `${surface} ${action.text} action is visible`);
      assert.match(action.className, /inline-flex/, `${surface} ${action.text} is rendered as a button-style action`);
      assert.match(action.className, /min-h-(?:11|12)/, `${surface} ${action.text} has a comfortable action height`);
      assert.match(action.className, /rounded-xl.*border.*bg-gradient-to-r/, `${surface} ${action.text} has a distinct button surface`);
      assert(action.left >= 0 && action.right <= layout.viewport, `${surface} ${action.text} stays in the viewport: ${JSON.stringify(layout)}`);
    }
    await browser.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)");
    await wait(100);
    const handoffViewport = await browser.evaluate("(()=>{const rect=document.querySelector('[data-testid=human-handoff-offer]').getBoundingClientRect();return {top:rect.top,bottom:rect.bottom,height:innerHeight}})()");
    assert(handoffViewport.top >= 0 && handoffViewport.bottom <= handoffViewport.height, `${surface} handoff card is not clipped vertically: ${JSON.stringify(handoffViewport)}`);
    const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(`/tmp/dbc-gaffer-human-handoff-${width}.png`, Buffer.from(screenshot.data, "base64"));
  }
  const handoff = await browser.evaluate("document.querySelector('[data-testid=human-handoff-offer]')?.innerText"); assert.match(handoff, /Ask the team/, "A rental-specific escalation is offered inside the current rental chat");
  assert.match(handoff, /Ask the team to reply/, "The escalation action explains what it requests");
  await browser.evaluate("(()=>{const button=document.querySelector('[data-testid=human-handoff-offer] button');button.click();button.click()})()"); await until("window.fixture.handoffCount===1&&document.querySelector('[data-testid=human-handoff-offer]').innerText.includes('Request sent. The team can reply here.')", "Rental escalation remains in the existing conversation and duplicate clicks are ignored");
  assert.deepEqual(errors, [], "Contact and rental-chat actions render without browser errors");
  console.log(JSON.stringify({ result: "PASS", surfaces: ["Contact Us", "Gaffer message", "rental conversation"], responsiveWidths: [320, 390, 768, 1280, 1440], resolvedAnswerHasNoUnsolicitedCTA: true, actionButtons: ["/contact", "current rental chat"], messagesSent: 0, emailsSent: 0 }));
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { browser?.close(); chrome?.kill("SIGTERM"); if (server) await new Promise(resolve => server.close(resolve)); fs.rmSync(work, { recursive: true, force: true }); });
