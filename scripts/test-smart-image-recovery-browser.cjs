const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");

const browserHelper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", browserHelper.slice(0, browserHelper.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const root = path.resolve(__dirname, "..");
  const bundle = await esbuild.build({
    stdin: {
      contents: `import React from 'react';import{createRoot}from'react-dom/client';import{SmartImage}from'./src/components/SmartImage';const root=createRoot(document.getElementById('root'));root.render(<main><section><b>FX3 listing photo</b><div id="transient"><SmartImage src="/transient-fx3.png" alt="Sony FX3 camera" loading="eager" className="frame"/></div></section><section><b>GM lens listing photo</b><div id="fallback"><SmartImage src="/stale-lens.png" fallbackSources={["/reviewed-lens.png"]} alt="Sony 24–70mm lens" loading="eager" className="frame"/></div></section></main>);`,
      resolveDir: root,
      loader: "tsx",
    },
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
  });
  const requests = { "/transient-fx3.png": 0, "/stale-lens.png": 0, "/reviewed-lens.png": 0 };
  const fx3Photo = fs.readFileSync(path.join(root, "scripts/fixtures/listing-photos/sony-fx3-16-35mm-kit.jpg"));
  const lensPhoto = fs.readFileSync(path.join(root, "scripts/fixtures/listing-photos/sony-24-70mm-lens.jpg"));
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("Content-Type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url in requests) {
      requests[request.url]++;
      response.setHeader("Cache-Control", "no-store");
      if (request.url === "/transient-fx3.png" && requests[request.url] === 1 || request.url === "/stale-lens.png") {
        response.statusCode = 503;
        return response.end();
      }
      response.setHeader("Content-Type", "image/jpeg");
      return response.end(request.url === "/reviewed-lens.png" ? lensPhoto : fx3Photo);
    }
    response.setHeader("Content-Type", "text/html");
    response.end(`<meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;background:#111;color:#eee;font:14px Arial}main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;padding:20px;min-width:0}section{min-width:0;border:1px solid #62513e;border-radius:20px;padding:16px;background:linear-gradient(145deg,#29251f,#151515)}.frame{min-width:0;height:180px;width:100%;margin-top:12px;border-radius:14px;background:#080808}.relative{position:relative}.absolute{position:absolute}.inset-0{inset:0}.overflow-hidden{overflow:hidden}.h-full{height:100%}.w-full{width:100%}.object-cover{object-fit:cover}img{object-fit:contain;transition:transform .2s}section:hover img{transform:scale(1.02)}@media(max-width:600px){main{grid-template-columns:minmax(0,1fr);padding:12px}.frame{height:140px}}</style><div id="root"></div><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-smart-image-recovery-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore" });
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) {
      try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; }
      catch { await wait(100); }
    }
    assert(port, "Headless browser starts");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect();
    await browser.cmd("Runtime.enable");
    await browser.cmd("Page.enable");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    const until = async expression => {
      for (let attempt = 0; attempt < 120; attempt++) {
        if (await browser.evaluate(expression)) return;
        await wait(50);
      }
      throw Error(`Timed out: ${expression}; requests=${JSON.stringify(requests)}; image=${JSON.stringify(await browser.evaluate(`(()=>{const image=document.querySelector('#transient img');return image&&{src:image.getAttribute('src'),complete:image.complete,width:image.naturalWidth,height:image.naturalHeight,pending:image.dataset.imagePending}})()`))}`);
    };
    await until(`document.querySelector('#transient img')?.naturalWidth>0`);
    await until(`document.querySelector('#fallback img')?.getAttribute('src')==='/reviewed-lens.png'&&document.querySelector('#fallback img')?.naturalWidth>0`);
    assert.equal(requests["/transient-fx3.png"], 2, "A temporary catalog-image failure gets exactly one retry before a fallback");
    assert.equal(requests["/stale-lens.png"], 2, "A persistently unavailable image is retried once, not looped");
    assert.equal(requests["/reviewed-lens.png"], 1, "A failed primary advances to the real reviewed catalogue fallback");
    for (const width of [320, 390, 768, 1280, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await wait(60);
      const state = await browser.evaluate(`(()=>{const images=[...document.querySelectorAll('img')];return{count:images.length,loaded:images.every(image=>image.complete&&image.naturalWidth>0),overflow:document.documentElement.scrollWidth>visualViewport.width,docWidth:document.documentElement.scrollWidth,viewport:visualViewport.width,innerWidth,opacities:images.map(image=>getComputedStyle(image).opacity),frames:[...document.querySelectorAll('.frame')].map(frame=>{const r=frame.getBoundingClientRect();return{width:r.width,height:r.height}})}})()`);
      assert.equal(state.count, 2, `Both product photos render at ${width}px`);
      assert(state.loaded && !state.overflow && state.frames.every(frame => frame.width > 0 && frame.height > 0), `Product photo frames stay loaded and in bounds at ${width}px: ${JSON.stringify(state)}`);
      const hoverPoint = await browser.evaluate(`(()=>{const r=document.querySelector('#transient').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await browser.cmd("Input.dispatchMouseEvent", { type: "mouseMoved", ...hoverPoint });
      assert(await browser.evaluate(`document.querySelector('#transient img')?.naturalWidth>0`), `Hover does not hide a recovered listing image at ${width}px`);
      if (width === 390 || width === 768 || width === 1440) {
        const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        fs.writeFileSync(`/tmp/dbc-smart-image-recovery-${width}.png`, Buffer.from(screenshot.data, "base64"));
      }
    }
    console.log("PASS SmartImage: transient errors retry once, stale catalog photos fall back to reviewed images, and hover preserves loaded frames at 320, 390, 768, 1280, and 1440px. Screenshots: /tmp/dbc-smart-image-recovery-{390,768,1440}.png");
  } finally {
    browser?.close();
    if (chrome.exitCode === null) {
      const done = new Promise(resolve => chrome.once("exit", resolve));
      chrome.kill();
      await done;
    }
    await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
