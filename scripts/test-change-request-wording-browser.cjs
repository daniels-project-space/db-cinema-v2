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
    stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{ChangeRequest}from'./src/components/account/ChangeRequest';createRoot(document.getElementById('root')).render(<ChangeRequest booking={{_id:'booking',status:'confirmed',lineItems:[{title:'Camera'},{title:'Lens'}]}}/>);`, resolveDir: root, loader: "tsx" },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    plugins: [{ name: "fixtures", setup(build) {
      build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/account\/AccountProvider)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "js", contents: args.path === "convex/react" ? `export const useMutation=()=>window.requestChange;` : args.path.includes("AccountProvider") ? `export const useAccount=()=>({token:'fixture',me:{customerActionsEnabled:true}});` : `export const api={changes:{requestBookingChange:'request'}};` }));
    } }],
  });
  const server = http.createServer((request, response) => request.url === "/bundle.js" ? response.end(bundle.outputFiles[0].text) : response.end(`<div id="root"></div><script>window.calls=[];window.requestChange=async args=>window.calls.push(args)</script><script src="/bundle.js"></script>`));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-change-wording-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore" });
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${profile}/DevToolsActivePort`, "utf8").split("\n")[0]; break; } catch { await wait(100); } } assert(port);
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd("Runtime.enable"); await client.cmd("Page.enable");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("document.body.textContent.includes('Request extra days')"); attempt++) await wait(50);
    assert.match(await client.evaluate("document.body.textContent"), /Request different dates/);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Request extra days')).click()`); await wait(50);
    assert.match(await client.evaluate("document.body.textContent"), /leave all unchecked for the whole rental/i);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Send extension request')).click()`); await wait(50);
    assert.equal(await client.evaluate("window.calls[0].type"), "extend");
    assert.equal(await client.evaluate("window.calls[0].lineItemIndexes"), undefined);
    assert.match(await client.evaluate("document.body.textContent"), /we'll confirm in your chat/i);
    console.log("PASS request labels describe an extension request, not an immediate change.");
  } finally {
    if (client) client.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; } server.close(); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
