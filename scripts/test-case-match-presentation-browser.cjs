const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path"), { spawn } = require("node:child_process");
const esbuild = require("esbuild"), postcss = require("postcss");
const source = fs.readFileSync("scripts/test-membership-browser.cjs", "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {AdminCaseMatches} from './src/components/admin/AdminCaseMatches';createRoot(document.getElementById('root')).render(<main data-product="DB Cinema Rentals" data-route="/admin?fixture=case-history" style={{padding:16,maxWidth:380}}><AdminCaseMatches token="fixture-admin" bookingId="fixture-rental"/></main>);`, resolveDir: process.cwd(), loader: "jsx" }, bundle: true, write: false, plugins: [{ name: "fixture", setup(build) {
    build.onResolve({ filter: /^convex\/react$|_generated\/api$/ }, args => ({ path: args.path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "jsx", contents: args.path === "convex/react" ? `export const useQuery=ref=>ref==='matchingCases'?{page:[{caseId:'known',bookingId:'rental-known',status:'open',title:'Camera body',details:'Existing case for this renter.',relationship:'known_renter'},{caseId:'possible',bookingId:'rental-other',status:'closed',title:'Lens housing',details:'Compare this separate account.',relationship:'possible_match'}],isDone:true}: {needsAttention:false};export const useMutation=()=>async()=>{};` : `export const api={caseIdentity:{matchingCases:'matchingCases',backfillStatus:'backfillStatus',retryBackfill:'retryBackfill'}};` }));
  } }] });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css", "utf8"), { from: path.resolve("src/app/globals.css") });
  const fontCss = fs.readFileSync("src/app/fonts.css", "utf8");
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (pathname === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(fontCss + css.css); }
    if (pathname.startsWith("/fonts/")) { const file = path.join(process.cwd(), "public", pathname); if (!fs.existsSync(file)) { response.statusCode = 404; return response.end(); } response.setHeader("content-type", "font/woff2"); return fs.createReadStream(file).pipe(response); }
    response.setHeader("content-type", "text/html"); response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><html class="inter_c15e96cb-module__0bjUvq__variable"><body class="font-sans" style="background:#111;color:white"><div id="root"></div><script src="/bundle.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-case-match-ui-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${directory}`], { stdio: "ignore" });
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${directory}/DevToolsActivePort`, "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd("Page.enable");
    for (const width of [320, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: width < 600 });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/admin?fixture=case-history` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Rental case history\\"]")'); attempt++) await wait(100);
      await client.evaluate("document.fonts.ready");
      const layout = await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Rental case history"]');const rect=panel.getBoundingClientRect();return{product:document.querySelector('main').dataset.product,route:location.pathname,fixture:location.search,font:getComputedStyle(panel).fontFamily,text:panel.innerText,width:document.documentElement.scrollWidth,right:rect.right,rows:[...panel.querySelectorAll('summary')].map(item=>{const r=item.getBoundingClientRect();return{left:r.left,right:r.right,height:r.height}})}})()`);
      assert.equal(layout.product, "DB Cinema Rentals"); assert.equal(layout.route, "/admin"); assert.equal(layout.fixture, "?fixture=case-history"); assert.match(layout.font, /Inter/i);
      assert.match(layout.text, /This renter/); assert.match(layout.text, /Possible match/); assert(layout.width <= width && layout.right <= width, JSON.stringify(layout));
      assert(layout.rows.every(row => row.left >= 0 && row.right <= width && row.height > 0), JSON.stringify(layout));
      fs.writeFileSync(`/tmp/dbc-case-history-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }
    console.log("PASS actual case panel fixture: intended product, admin route, Inter role, relationship labels and viewport bounds at 320/1280px; mocked data only.");
  } finally {
    if (client) { client.close(); await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`).catch(() => {}); }
    if (chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await exited; }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
