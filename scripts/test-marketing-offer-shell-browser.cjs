const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, "..");
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{MarketingOfferShell}from'./src/components/marketing/MarketingOfferShell';createRoot(document.getElementById('root')).render(<MarketingOfferShell/>);`;
  const bundle = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", plugins: [{ name: "fixtures", setup(build) {
    build.onResolve({ filter: /^(convex\/react|next\/navigation|next\/link|@cvx\/_generated\/api|@\/components\/SiteHeader|@\/components\/cart\/CartProvider)$/ }, (args) => ({ path: args.path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({ loader: "jsx", resolveDir: root, contents:
      args.path === "convex/react" ? `export const useQuery=(_ref,args)=>args==='skip'?undefined:window.fixtureOffer;` :
      args.path === "next/navigation" ? `export const useRouter=()=>({push:path=>window.fixtureDestination=path});` :
      args.path === "next/link" ? `import React from 'react';export default function Link({href,children,...rest}){return <a href={href} {...rest}>{children}</a>}` :
      args.path === "@cvx/_generated/api" ? `export const api={promo:{marketingOfferBySlug:'fixture'}};` :
      args.path === "@/components/SiteHeader" ? `import React from 'react';export function SiteHeader(){return <header>DB Cinema Rentals</header>}` :
      `export const useCart=()=>({items:[],hydrated:true,setPromoAsync:code=>window.fixtureSave(code)});` }));
  }}] });
  const server = http.createServer((req, res) => {
    if (req.url === "/bundle.js") { res.setHeader("content-type", "text/javascript"); return res.end(bundle.outputFiles[0].text); }
    res.setHeader("content-type", "text/html");
    return res.end(`<div id="root"></div><script>window.fixtureOffer=location.search.includes('missing')?null:{campaignName:'Fixture offer',code:'fixture20',type:'percent',value:20,minSubtotal:80,expiry:location.search.includes('expired')?Date.now()-1:null,onceOnly:true};window.fixtureSave=async code=>{window.saved=code};</script><script src="/bundle.js"></script>`);
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-offer-shell-"));
  const chrome = (await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let browser;
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    let port;
    for (let attempt = 0; attempt < 300 && !port; attempt++) {
      try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { await wait(100); }
    }
    assert(port, "Chrome debugging port is available");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect();
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/offer/fixture-campaign` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('button')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.body.innerText"), /Fixture offer[\s\S]*20%[\s\S]*FIXTURE20/);
    assert.match(await browser.evaluate("document.body.innerText"), /One use per customer email/);
    await browser.evaluate(`window.fixtureSave=()=>Promise.reject(Error('synthetic storage failure'));document.querySelector('button').click()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(30);
    assert.match(await browser.evaluate("document.querySelector('[role=alert]').innerText"), /couldn't save/i);
    assert.equal(await browser.evaluate("window.fixtureDestination || null"), null);
    await browser.evaluate(`window.fixtureSave=code=>new Promise(resolve=>{window.saved=code;window.finishSave=resolve});document.querySelector('button').click()`);
    await wait(100);
    assert.equal(await browser.evaluate("window.fixtureDestination || null"), null, "navigation waits for durable save");
    assert.equal(await browser.evaluate("window.saved"), "fixture20");
    await browser.evaluate("window.finishSave()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.fixtureDestination"); attempt++) await wait(30);
    assert.equal(await browser.evaluate("window.fixtureDestination"), "/gear");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/offer/fixture-campaign?expired=1` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.body.innerText.includes('Offer unavailable')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.body.innerText"), /Offer unavailable/);
    assert.equal(await browser.evaluate("!!document.querySelector('button')"), false, "expired offers cannot be applied");
    console.log("PASS campaign offer shell: display, save failure, and awaited navigation");
  } finally {
    if (browser) browser.close();
    if (chrome.exitCode === null) { const done = new Promise((resolve) => chrome.once("exit", resolve)); chrome.kill(); await done; }
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch((error) => { console.error(error.stack); process.exitCode = 1; });
