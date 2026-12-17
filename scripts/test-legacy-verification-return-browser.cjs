const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const bundle = await esbuild.build({
    stdin: { resolveDir: process.cwd(), loader: "jsx", contents: `
      import React from "react";
      import { createRoot } from "react-dom/client";
      import VerifyReturnPage from "./src/app/verify/return/page";
      const root = createRoot(document.getElementById("root"));
      window.renderFixture = () => root.render(<VerifyReturnPage />);
      window.renderFixture();
    ` },
    tsconfig: "tsconfig.json", bundle: true, write: false, jsx: "automatic",
    plugins: [{ name: "fixture", setup(build) {
      const mocks = {
        "next/navigation": 'export const useSearchParams=()=>new URLSearchParams(location.search);',
        "next/link": 'import React from "react"; export default function Link(props){return <a {...props}/>}',
        "convex/react": 'export const useAction=ref=>window.actions[ref];',
        "@cvx/_generated/api": 'export const api={identity:{refresh:"rental",refreshAccount:"account"}};',
        "@/components/account/AccountProvider": 'export const useAccount=()=>({token:window.token,loading:false});',
        "@/components/SiteHeader": 'export const SiteHeader=()=>null;',
        "@/components/icons": 'export const IconCheck=()=>null,IconShield=()=>null;',
      };
      build.onResolve({ filter: /^(next\/(navigation|link)|convex\/react|@cvx\/|@\/components\/)/ }, args => (
        Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: "fixture" } : null
      ));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "jsx", resolveDir: process.cwd(), contents: mocks[args.path] }));
    }}],
  });
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") {
      response.setHeader("content-type", "text/javascript");
      return response.end(bundle.outputFiles[0].text);
    }
    response.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>
      window.token="first";window.requests=[];
      const schedule=window.setTimeout;
      window.setTimeout=(fn,ms,...args)=>schedule(fn,ms===45000?300:ms,...args);
      window.actions=Object.fromEntries(["rental","account"].map(kind=>[kind,args=>new Promise(resolve=>window.requests.push({kind,args,resolve}))]));
    </script><script src="/bundle.js"></script>`);
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-legacy-verify-return-"));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const chrome = spawn(process.env.DBC_CHROME_PATH || "/opt/google/chrome/chrome", [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  ], { stdio: "ignore" });
  let browser;
  try {
    let port;
    for (let i = 0; i < 80 && !port; i++) {
      try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; }
      catch { await wait(50); }
    }
    assert(port);
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect();
    await browser.cmd("Page.enable");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    async function until(expression) {
      for (let i = 0; i < 80; i++) {
        if (await browser.evaluate(expression)) return;
        await wait(30);
      }
      assert.fail(`Missing browser state for ${expression}`);
    }
    await until(`document.body?.innerText.includes("Verification link incomplete")`);
    assert.equal(await browser.evaluate("window.requests.length"), 0);
    await browser.evaluate(`history.replaceState(null,"","/?booking=first-rental");window.renderFixture()`);
    await until(`window.requests.length===1`);
    await browser.evaluate(`history.replaceState(null,"","/?account=1");window.token="second";window.renderFixture()`);
    await until(`window.requests.length===2`);
    await browser.evaluate(`window.requests[0].resolve({status:"verified"})`);
    await until(`document.body?.innerText.includes("couldn’t check your verification status")`);
    assert.doesNotMatch(await browser.evaluate("document.body.innerText"), /Identity verified/);
    await browser.evaluate(`[...document.querySelectorAll("button")].find(button=>button.textContent.includes("Check status again")).click()`);
    await until(`window.requests.length===3`);
    assert.deepEqual(await browser.evaluate("window.requests[2].args"), { token: "second" });
    await browser.evaluate(`window.requests[2].resolve({status:"verified"})`);
    await until(`document.body?.innerText.includes("Identity verified")`);
    await browser.evaluate(`history.replaceState(null,"","/?booking=second-rental");window.token=null;window.renderFixture()`);
    await until(`document.body?.innerText.includes("Sign in to your account")`);
    assert.equal(await browser.evaluate(`document.querySelector("a").getAttribute("href")`), "/account?rental=second-rental&next=verification");
    console.log("PASS legacy verification return missing link, stale account scope, timeout, retry and exact sign-in redirect.");
  } finally {
    browser?.close();
    await new Promise(resolve => { if (chrome.exitCode !== null) return resolve(); chrome.once("exit", resolve); chrome.kill(); });
    server.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
