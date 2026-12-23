const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const root = path.resolve(__dirname, "..");
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const bundle = await require("esbuild").build({
    stdin: { contents: `import React from "react";import {createRoot} from "react-dom/client";import {CancellationSettlementText} from "./src/components/rentals/CancellationSettlementText";const fixtures=[{status:"succeeded",settlement:{unpaid:false,refundPence:4500,refundBreakdown:{rentalRefundPence:2500,securityRefundPence:2000},creditPence:700,creditOffsetPence:1300}},{status:"processing",settledBooking:{refundPence:4500,refundState:"approval",holdState:"processing",creditPence:0}},{status:"succeeded",settlement:{unpaid:false,refundPence:0,creditPence:0}}];createRoot(document.getElementById("root")).render(<main>{fixtures.map((progress,index)=><div key={index} role="status"><CancellationSettlementText progress={progress}/></div>)}</main>);`, resolveDir: root, loader: "tsx" },
    bundle: true, write: false, outdir: "/tmp/dbc-settlement-bundle", platform: "browser", format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  });
  const css = (await require("postcss")([require("@tailwindcss/postcss")({ base: root })]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css;
  const js = bundle.outputFiles.find(file => file.path.endsWith(".js")).text;
  const moduleCss = bundle.outputFiles.find(file => file.path.endsWith(".css")).text;
  const server = http.createServer((req, res) => {
    if (req.url === "/app.js") { res.setHeader("Content-Type","text/javascript"); return res.end(js); }
    if (req.url === "/app.css") { res.setHeader("Content-Type","text/css"); return res.end(css + "\n" + moduleCss); }
    res.setHeader("Content-Type","text/html"); res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><style>body{margin:0;padding:16px;background:#0d0e10;color:white;font:14px Arial,sans-serif}main{max-width:640px;margin:auto;display:grid;gap:14px}</style><div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-settlement-browser-"));
  const launch = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" });
  let browser;
  try {
    let port;
    for (let n=0;n<100&&!port;n++) { try { port=launch.port; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect("about:blank"); await browser.cmd("Page.enable");
    for (const width of [320,390,768,1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?width=${width}`});
      for(let n=0;n<100&&!await browser.evaluate('document.querySelectorAll(\' [aria-label="Cancellation settlement"]\').length===3');n++) await wait(40);
      const state = await browser.evaluate(`(()=>{const cards=[...document.querySelectorAll('[aria-label="Cancellation settlement"]')];return {count:cards.length, fits:cards.every(c=>c.scrollWidth<=c.clientWidth+1), page:document.documentElement.scrollWidth, text:cards.map(c=>c.innerText), split:cards[0]?.querySelectorAll('[class*="splitCell"]').length, glyph:!!cards[0]?.querySelector('[data-testid="chat-aperture-orbit"]')}})()`);
      assert.equal(state.count,3); assert(state.fits); assert.equal(state.page,width); assert.equal(state.split,2); assert(state.glyph);
      assert.match(state.text[0],/£45.00 refunded to your original payment method/);
      assert.match(state.text[0],/£7.00 account credit issued/);
      assert.match(state.text[0],/£13.00 applied to a previous membership credit reversal/);
      assert.match(state.text[1],/card refund awaiting approval/); assert.doesNotMatch(state.text[1],/refunded/);
      assert.match(state.text[2],/No refund or account credit was issued/);
      const shot=await browser.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(`/tmp/dbc-cancellation-settlement-${width}.png`,Buffer.from(shot.data,"base64"));
    }
    await browser.cmd("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    assert.equal(await browser.evaluate("getComputedStyle(document.querySelector('[data-testid=chat-aperture-orbit]')).animationName"),"none");
    console.log("PASS cancellation settlement visuals at 320/390/768/1440, truthful states and reduced motion.");
  } finally {
    browser?.close();
    await launch.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:20,retryDelay:150});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
