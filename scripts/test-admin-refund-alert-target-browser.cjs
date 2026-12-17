const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");
const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = delay => new Promise(resolve => setTimeout(resolve, delay));
const fixture = `import React from 'react';import{createRoot}from'react-dom/client';import{OrphanPriceRefunds}from'./src/components/admin/OrphanPriceRefunds';createRoot(document.getElementById('root')).render(<OrphanPriceRefunds token="fixture-admin" focus={{refundId:'re_refund_123',paymentIntentId:'pi_pay_123'}}/>);`;
const mocks = { name: "admin-refund-alert-target", setup(build) {
  build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api)$/ }, args => ({ path: args.path, namespace: "fixture" }));
  build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: args.path === "convex/react"
    ? `export function useQuery(ref){return ref==='cancellationRefundAlerts.adminUnmatchedByRefund'?{id:'row-1',refundId:'re_refund_123',paymentIntentId:'pi_pay_123',status:'succeeded',firstObservedAt:${Date.UTC(2030,0,1)},nextAttemptAt:${Date.UTC(2030,0,2)}}:null};export function usePaginatedQuery(){return{status:'Exhausted',results:[],loadMore(){}}};export function useAction(){return async()=>({})};`
    : `const refs=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,name)=>String(group)+'.'+String(name)})});export const api=refs;`, loader: "js" }));
} };

(async () => {
  const bundle = await esbuild.build({ stdin: { contents: fixture, resolveDir: root, loader: "tsx" }, bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", plugins: [mocks], define: { "process.env.NODE_ENV": '"production"' } });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="margin:0;background:#101010;color:#eee"><main id="root" style="max-width:980px;margin:32px auto;padding:0 16px"></main><script src="/bundle.js"></script></body></html>';
  const server = http.createServer((request, response) => { const files = { "/": ["text/html", html], "/style.css": ["text/css", css.css], "/bundle.js": ["text/javascript", bundle.outputFiles[0].text] }; const file = files[new URL(request.url, "http://localhost").pathname]; response.writeHead(file ? 200 : 404, { "Content-Type": file?.[0] ?? "text/plain" }); response.end(file?.[1] ?? "Not found"); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-refund-alert-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${directory}`, "about:blank"], { stdio: "ignore" });
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(path.join(directory, "DevToolsActivePort"), "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd("Page.enable"); await client.cmd("Runtime.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }); await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 50 && !await client.evaluate('!!document.querySelector("[data-testid=selected-unmatched-refund]")'); attempt++) await wait(100);
    assert.match(await client.evaluate('document.querySelector("#admin-refund-checks summary").innerText'), /Refunds to check/);
    assert.equal(await client.evaluate('document.querySelector("#admin-refund-checks").open'), true, "Opening an unmatched-refund alert reveals the refund review section");
    assert.match(await client.evaluate('document.querySelector("[data-testid=selected-unmatched-refund]").innerText'), /re_refund_123/);
    assert.match(await client.evaluate('document.querySelector("[data-testid=selected-unmatched-refund]").innerText'), /pi_pay_123/);
    assert.match(await client.evaluate('document.querySelector("[data-testid=selected-unmatched-refund]").innerText'), /succeeded/);
    assert.equal(await client.evaluate('document.activeElement?.dataset.testid'), "selected-unmatched-refund", "Keyboard focus moves to the exact refund");
    const desktop = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-refund-alert-target-desktop.png", Buffer.from(desktop.data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true }); await wait(100);
    assert.equal(await client.evaluate("document.documentElement.scrollWidth<=innerWidth"), true, "Exact refund references do not cause mobile overflow");
    assert.equal(await client.evaluate('document.querySelector("[data-testid=selected-unmatched-refund]").innerText.includes("pi_pay_123")'), true);
    const mobile = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-refund-alert-target-mobile.png", Buffer.from(mobile.data, "base64"));
    console.log("PASS unmatched-refund alert target: exact refund/payment status, expanded inbox destination and desktop/mobile layout; synthetic data only.");
  } finally { if (client) { client.close(); await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`).catch(() => {}); } if (chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await exited; } server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await wait(300); await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
