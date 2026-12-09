const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-renter-cancellation-tile-"));
  const entry = path.join(directory, "fixture.tsx");
  fs.writeFileSync(entry, `import React,{useState}from"react";import{createRoot}from"react-dom/client";import{RenterCancellationOptions}from${JSON.stringify(path.join(root,"src/components/rentals/RenterCancellationOptions.tsx"))};function Fixture(){const[choice,setChoice]=useState(null);const kind=new URLSearchParams(location.search).get("kind")||"full_refund";return <main style={{width:"min(calc(100vw - 32px),700px)",margin:"28px auto",padding:"12px",borderRadius:24,background:"rgba(255,255,255,.025)"}}><RenterCancellationOptions bookingId="tile-fixture" version="2026-11-v34" kind={kind} unpaid={false} timing={kind==="full_refund"?"More than 7 calendar days before first item starts":kind==="store_credit"?"Over 48 hours before pickup, and under 7 calendar days before first item starts":"48 hours or less before pickup"} choice={choice} onChoice={setChoice}/></main>}const rootNode=createRoot(document.getElementById("root"));window.renderTile=kind=>{history.replaceState(null,"","?kind="+encodeURIComponent(kind));rootNode.render(<Fixture/>)};rootNode.render(<Fixture/>);`);

  const moduleStyles = [];
  const bundle = await require("esbuild").build({
    absWorkingDir: root,
    nodePaths: [path.join(root, "node_modules")],
    entryPoints: [entry],
    outdir: path.join(directory, "bundle"),
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    loader: { ".css": "local-css" },
    tsconfig: path.join(root, "tsconfig.json"),
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    plugins: [{ name: "renter-cancellation-policy-fixture", setup(build) {
      build.onResolve({ filter: /^@\/lib\/cancellationPolicy$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ loader: "js", contents: `export const isInclusiveSevenDayCancellationVersion=v=>v==="2026-11-v34";export const isLessThan48HoursCancellationVersion=v=>v==="2026-11-v28"||v==="2026-11-v29"||v==="2026-11-v33";export const isNoRefundWithin48HoursCancellationVersion=v=>String(v).startsWith("2026-11-v");` }));
      build.onResolve({ filter: /\.module\.css$/ }, args => ({ path: path.resolve(args.resolveDir, args.path), namespace: "fixture-css" }));
      build.onLoad({ filter: /.*/, namespace: "fixture-css" }, args => {
        const css = fs.readFileSync(args.path, "utf8");
        moduleStyles.push(css);
        const names = [...new Set([...css.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)].map(match => match[1]))];
        return { loader: "js", contents: `export default ${JSON.stringify(Object.fromEntries(names.map(name => [name, name])))};` };
      });
    } }],
  });
  const js = bundle.outputFiles.find(file => file.path.endsWith(".js"))?.text;
  assert(js, "The isolated renter cancellation browser fixture bundles");
  const tailwind = await require("postcss")([require("@tailwindcss/postcss")({ base: root })])
    .process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const css = `${tailwind.css}\n${moduleStyles.join("\n")}\nhtml,body,#root{margin:0;min-height:100%;background:#090a0d;color:#f4f1ed;font-family:Inter,Arial,sans-serif}*{box-sizing:border-box}`;

  const server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") { response.setHeader("Content-Type", "application/javascript"); return response.end(js); }
    if (request.url === "/fixture.css") { response.setHeader("Content-Type", "text/css"); return response.end(css); }
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-renter-cancellation-chrome-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore", detached: true });
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) {
      try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; }
      catch { await wait(100); }
    }
    assert(port, "A temporary isolated Chrome profile starts");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect("about:blank");
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");

    for (const [width, height] of [[390, 844], [1280, 900]]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
      const base = `http://127.0.0.1:${server.address().port}/?kind=full_refund`;
      await browser.cmd("Page.navigate", { url: base });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`!!document.querySelector('[data-testid="renter-cancellation-summary"] ol')`); attempt++) await wait(40);
      const fullRefund = await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="renter-cancellation-summary"]'),current=card.querySelector('[class*="current"]'),line=card.querySelector('[data-testid="renter-cancellation-policy-line"]'),active=card.querySelector('ol li[aria-current="step"]'),activeOutcome=active?.querySelector('.window p'),choices=[...card.querySelectorAll('fieldset label')],glyph=card.querySelector('[class*="aperture"]')?.getBoundingClientRect(),labels=choices.map(label=>{const r=label.getBoundingClientRect();return{height:r.height,left:r.left,right:r.right}}),box=card.getBoundingClientRect();return{visible:box.width>0&&box.height>0,overflow:document.documentElement.scrollWidth>innerWidth||card.scrollWidth>card.clientWidth+1,cardWidth:box.width,policyLine:line?.textContent.trim(),policyHidden:getComputedStyle(current).position==='absolute'&&current.getAttribute('aria-hidden')==='true',activeOutcome:activeOutcome?.textContent.trim(),activeLabel:active?.textContent.includes('Your window'),visibleOutcomeCopies:[...card.querySelectorAll('.window p')].filter(p=>p.getClientRects().length&&p.textContent.trim()==='Full refund or 100% account credit').length,choices:labels,glyphWidth:glyph?.width}})()`);
      assert(fullRefund.visible && !fullRefund.overflow, `${width}px full-refund tile fits without clipping: ${JSON.stringify(fullRefund)}`);
      assert(fullRefund.policyHidden, `${width}px summary outcome is retained for logic but hidden because the selected timeline row already states it`);
      assert.equal(fullRefund.activeOutcome, "Full refund or 100% account credit", `${width}px the active window shows the exact available outcome`);
      assert(fullRefund.activeLabel && fullRefund.visibleOutcomeCopies === 1, `${width}px the active outcome appears once in the visible timeline`);
      assert.equal(fullRefund.choices.length, 2, `${width}px both eligible settlement options are visible`);
      assert(fullRefund.choices.every(choice => choice.height >= 44 && choice.left >= 0 && choice.right <= width), `${width}px settlement choices remain touch-sized and inside the viewport`);
      assert(fullRefund.glyphWidth <= (width < 768 ? 64 : 90), `${width}px the aperture glyph stays secondary to the policy content`);
      const screenshot = `/tmp/dbc-renter-cancellation-tile-${width}.png`;
      const captured = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      fs.writeFileSync(screenshot, Buffer.from(captured.data, "base64"));
      console.log(`PASS ${width}px full-refund tile; screenshot ${screenshot}`);
      await browser.evaluate(`document.querySelector('fieldset input[type="radio"]').click()`);
      assert.equal(await browser.evaluate(`document.querySelector('fieldset input[type="radio"]').checked`), true, `${width}px renters can choose a payment method`);

      for (const [kind, expected] of [["store_credit", "100% account credit only"], ["no_refund", "No refund or account credit"]]) {
        await browser.evaluate(`window.renderTile(${JSON.stringify(kind)})`);
        const state = await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="renter-cancellation-summary"]'),active=card.querySelector('ol li[aria-current="step"]'),outcome=active?.querySelector('.window p')?.textContent.trim();return{radios:card.querySelectorAll('input[type="radio"]').length,outcome,marked:!!active}})()`);
        assert.equal(state.radios, 0, `${width}px ${kind} does not expose a refund/credit choice`);
        assert.equal(state.outcome, expected, `${width}px ${kind} shows the correct active-window outcome`);
        assert(state.marked, `${width}px ${kind} marks its current timeline window`);
      }
    }
  } finally {
    browser?.close();
    if (chrome.exitCode === null) { try { process.kill(-chrome.pid, "SIGTERM"); } catch { chrome.kill("SIGTERM"); } }
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
