const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-form-seven-overlay-"));
  const outfile = path.join(temp, "bundle.js");
  const entry = path.join(temp, "fixture.tsx");
  fs.writeFileSync(entry, `import {createRoot} from "react-dom/client";import {SignatureProductionsOverlay} from ${JSON.stringify(path.join(root, "src/components/SignatureProductionsOverlay.tsx"))};createRoot(document.getElementById("root")!).render(<SignatureProductionsOverlay open onClose={()=>{}}/>);`);
  const plugin = {
    name: "form-seven-overlay-fixture",
    setup(build) {
      build.onResolve({ filter: /^@\/components\/icons$/ }, () => ({ path: "icons", namespace: "fixture" }));
      build.onLoad({ filter: /^icons$/, namespace: "fixture" }, () => ({
        loader: "jsx",
        resolveDir: root,
        contents: `import React from "react";export function IconArrowRight({className}){return <svg className={className} aria-hidden="true" viewBox="0 0 16 16"><path d="M2 8h11M8 3l5 5-5 5" fill="none" stroke="currentColor"/></svg>}export function IconX({className}){return <svg className={className} aria-hidden="true" viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13" fill="none" stroke="currentColor"/></svg>}`,
      }));
    },
  };

  await esbuild.build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    tsconfig: path.join(root, "tsconfig.json"),
    nodePaths: [path.join(root, "node_modules")],
    plugins: [plugin],
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  });
  const css = await require("postcss")([require("@tailwindcss/postcss")({ base: root })])
    .process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });

  const server = http.createServer((request, response) => {
    if (request.url === "/") {
      response.setHeader("content-type", "text/html");
      return response.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="margin:0;background:#08090a;color:#fff"><div id="root"></div><script src="/bundle.js"></script></body></html>`);
    }
    if (request.url === "/bundle.js") {
      response.setHeader("content-type", "text/javascript");
      return fs.createReadStream(outfile).pipe(response);
    }
    if (request.url === "/style.css") {
      response.setHeader("content-type", "text/css");
      return response.end(css.css);
    }
    const assetPath = path.resolve(root, "public", `.${decodeURIComponent(new URL(request.url, "http://fixture.local").pathname)}`);
    if (assetPath.startsWith(path.resolve(root, "public") + path.sep) && fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
      const ext = path.extname(assetPath).toLowerCase();
      response.setHeader("content-type", ext === ".mp4" ? "video/mp4" : ext === ".webm" ? "video/webm" : ext === ".png" ? "image/png" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "application/octet-stream");
      return fs.createReadStream(assetPath).pipe(response);
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-form-seven-chrome-"));
  const chromePath = process.env.DBC_CHROME_PATH || process.env.CHROME_BIN || ["/usr/bin/google-chrome", "/opt/google/chrome/chrome", "/snap/bin/chromium"].find(fs.existsSync) || "chromium";
  const chrome = spawn(chromePath, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: ["ignore", "pipe", "pipe"], detached: true });
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) {
      try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").match(/^(\d+)/)?.[1]; }
      catch { await wait(100); }
    }
    assert(port, "Temporary Chromium starts for the short-height overlay test");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect(`http://127.0.0.1:${server.address().port}/`);
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    await browser.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });

    for (const [width, height] of [[320, 380], [390, 844], [1280, 380]]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`!!document.querySelector('[role="dialog"] .fs-overlay-panel footer')`); attempt++) await wait(50);
      // The dialog mounts before its opening phase and viewport-dependent
      // max-height have both settled. Let layout paint twice before measuring
      // the scrollport so this check does not race a short desktop resize.
      await wait(80);
      const initial = await browser.evaluate(`(() => {const panel=document.querySelector('[role="dialog"] .fs-overlay-panel'),footer=panel?.querySelector('footer'),r=panel?.getBoundingClientRect();return{width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,overflowY:panel&&getComputedStyle(panel).overflowY,clientHeight:panel?.clientHeight,scrollHeight:panel?.scrollHeight,top:r?.top,bottom:r?.bottom,footerBottom:footer?.getBoundingClientRect().bottom}})()`);
      assert(initial.clientHeight > 0, `Overlay panel mounts at ${width}×${height}: ${JSON.stringify(initial)}`);
      assert(initial.scrollWidth <= width, `Overlay has no horizontal overflow at ${width}×${height}`);
      assert.equal(initial.overflowY, "auto", `Overlay has its own vertical scroll area at ${width}×${height}`);
      assert(initial.top >= 0 && initial.bottom <= height, `Overlay stays inside the live viewport at ${width}×${height}: ${JSON.stringify(initial)}`);

      if (height <= 600) {
        assert(initial.scrollHeight > initial.clientHeight, `Short viewport gives the panel a scrollable content area at ${width}×${height}: ${JSON.stringify(initial)}`);
        // Set the scroll position directly: global `scroll-behavior:smooth`
        // can animate CSSOM scrolling for longer than this fixture's short
        // wait, which made the short-desktop assertion depend on animation
        // timing instead of checking whether the panel can reach its footer.
        await browser.evaluate(`(()=>{const panel=document.querySelector('[role="dialog"] .fs-overlay-panel');panel.scrollTop=panel.scrollHeight})()`);
        await wait(40);
        const bottom = await browser.evaluate(`(()=>{const panel=document.querySelector('[role="dialog"] .fs-overlay-panel'),footer=panel.querySelector('footer'),r=panel.getBoundingClientRect(),f=footer.getBoundingClientRect();return{scrollTop:panel.scrollTop,scrollHeight:panel.scrollHeight,clientHeight:panel.clientHeight,panelBottom:r.bottom,footerBottom:f.bottom}})()`);
        assert(bottom.scrollTop > 0, `Footer can be reached by scrolling the panel at ${width}×${height}: ${JSON.stringify(bottom)}`);
        assert(bottom.footerBottom <= bottom.panelBottom + 1, `Final actions are visible inside the panel at ${width}×${height}: ${JSON.stringify(bottom)}`);
      }
      const arrowSizes = await browser.evaluate(`(()=>[...document.querySelectorAll('.fs-cta-row svg')].map(svg=>{const box=svg.getBoundingClientRect();return{width:box.width,height:box.height}}))()`);
      assert(arrowSizes.length === 2 && arrowSizes.every(({ width: iconWidth, height: iconHeight }) => iconWidth <= 20 && iconHeight <= 20), `CTA arrows stay within their intended icon size at ${width}×${height}: ${JSON.stringify(arrowSizes)}`);
      const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-form-seven-overlay-${width}x${height}.png`, Buffer.from(screenshot.data, "base64"));
      console.log(`PASS FORM / SEVEN overlay ${width}×${height}: ${JSON.stringify(initial)}`);
    }
  } finally {
    browser?.close();
    if (chrome.exitCode === null) {
      const exited = new Promise(resolve => chrome.once("exit", resolve));
      try { process.kill(-chrome.pid, "SIGTERM"); } catch { chrome.kill("SIGTERM"); }
      if (await Promise.race([exited.then(() => true), wait(3000).then(() => false)]) === false) {
        try { process.kill(-chrome.pid, "SIGKILL"); } catch { chrome.kill("SIGKILL"); }
        await Promise.race([exited, wait(1000)]);
      }
    }
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
