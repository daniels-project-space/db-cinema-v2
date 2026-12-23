const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-renter-cancellation-tile-"));
  const entry = path.join(directory, "fixture.tsx");
  fs.writeFileSync(entry, `import React,{useState}from"react";import{createRoot}from"react-dom/client";import{RenterCancellationOptions}from${JSON.stringify(path.join(root,"src/components/rentals/RenterCancellationOptions.tsx"))};function Fixture(){const[choice,setChoice]=useState(null);const params=new URLSearchParams(location.search);const kind=params.get("kind")||"full_refund";const version=params.get("version")||"2026-11-v34";return <main style={{width:"min(calc(100vw - 32px),700px)",margin:"28px auto",padding:"12px",borderRadius:24,background:"rgba(255,255,255,.025)"}}><RenterCancellationOptions bookingId="tile-fixture" version={version} kind={kind} unpaid={false} choice={choice} onChoice={setChoice}/></main>}const rootNode=createRoot(document.getElementById("root"));window.renderTile=(kind,version="2026-11-v34")=>{history.replaceState(null,"","?"+new URLSearchParams({kind,version}));rootNode.render(<Fixture/>)};rootNode.render(<Fixture/>);`);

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
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) {
      try { port = global.__dbcLaunch0.port; }
      catch { await wait(100); }
    }
    assert(port, "A temporary isolated Chrome profile starts");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect("about:blank");
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");

    for (const [width, height] of [[320, 844], [390, 844], [768, 900], [1280, 900], [1440, 900]]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
      const base = `http://127.0.0.1:${server.address().port}/?kind=full_refund`;
      await browser.cmd("Page.navigate", { url: base });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`!!document.querySelector('[data-testid="renter-cancellation-summary"] ol')`); attempt++) await wait(40);
      const fullRefund = await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="renter-cancellation-summary"]'),current=card.querySelector('[class*="current"]'),line=card.querySelector('[data-testid="renter-cancellation-policy-line"]'),active=card.querySelector('ol li[aria-current="step"]'),activeOutcome=active?.querySelector('.window p'),choices=[...card.querySelectorAll('fieldset label')],glyph=card.querySelector('[class*="aperture"]')?.getBoundingClientRect(),labels=choices.map(label=>{const r=label.getBoundingClientRect();return{height:r.height,left:r.left,right:r.right}}),box=card.getBoundingClientRect(),timeline=card.querySelector('ol'),cards=[...card.querySelectorAll('ol .window')],columnCount=getComputedStyle(timeline).gridTemplateColumns.split(' ').length;return{visible:box.width>0&&box.height>0,overflow:document.documentElement.scrollWidth>innerWidth||card.scrollWidth>card.clientWidth+1||cards.some(item=>item.scrollWidth>item.clientWidth+1),cardWidth:box.width,policyLine:line?.textContent.trim(),policyHidden:getComputedStyle(current).position==='absolute'&&current.getAttribute('aria-hidden')==='true',activeOutcome:activeOutcome?.textContent.trim(),activeLabel:active?.textContent.includes('Your window'),visibleOutcomeCopies:[...card.querySelectorAll('.window p')].filter(p=>p.getClientRects().length&&p.textContent.trim()==='Full refund or 100% account credit').length,choices:labels,glyphWidth:glyph?.width,columnCount,windowMinHeight:getComputedStyle(cards[0]).minHeight,maxWindowHeight:Math.max(...cards.map(item=>item.getBoundingClientRect().height))}})()`);
      assert(fullRefund.visible && !fullRefund.overflow, `${width}px full-refund tile fits without clipping: ${JSON.stringify(fullRefund)}`);
      assert.equal(await browser.evaluate(`(() => {
        const card = document.querySelector('[data-testid="renter-cancellation-summary"]');
        const timeline = card.querySelector('ol').getBoundingClientRect();
        const booking = card.querySelector('[data-testid="renter-cancellation-booking-window"]');
        const terms = card.querySelector('a');
        return !card.querySelector('img') && booking.getBoundingClientRect().top >= timeline.bottom
          && booking.textContent.includes('7 or more London calendar days') && terms.getBoundingClientRect().height >= 44
          && terms.getAttribute('href') === '/legal/cancellation?version=2026-11-v34';
      })()`), true, `${width}px the booking timing follows the timeline and signed terms stay reachable`);
      assert(fullRefund.policyHidden, `${width}px summary outcome is retained for logic but hidden because the selected timeline row already states it`);
      assert.equal(fullRefund.activeOutcome, "Full refund or 100% account credit", `${width}px the active window shows the exact available outcome`);
      assert(fullRefund.activeLabel && fullRefund.visibleOutcomeCopies === 1, `${width}px the active outcome appears once in the visible timeline`);
      assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('ol li .number')].map(marker=>marker.textContent)`), ["1", "2", "3"], `${width}px all three timeline windows have visible sequence markers`);
      const calendarGlyphs = await browser.evaluate(`([...document.querySelectorAll('ol .windowGlyph')].map(glyph=>{const svg=glyph.querySelector('svg'),box=svg.getBoundingClientRect();return {width:box.width,height:box.height,calendar:!!svg.querySelector('rect'),marks:svg.querySelectorAll('path,circle').length}}))`);
      assert(calendarGlyphs.length===3&&calendarGlyphs.every(glyph=>glyph.calendar&&glyph.marks>=2&&glyph.width>=17&&glyph.height>=17),`${width}px all cancellation windows use distinct calendar glyphs: ${JSON.stringify(calendarGlyphs)}`);
      if(width>=1280) assert(calendarGlyphs.every(glyph=>glyph.width>=30&&glyph.height>=30),`${width}px desktop calendar glyphs have the reference's visual weight`);
      assert.equal(await browser.evaluate(`(() => {
        const current = document.querySelector('ol li[aria-current="step"]');
        const inactive = document.querySelector('ol li:not([aria-current])');
        return getComputedStyle(current.querySelector('.window')).borderColor !== getComputedStyle(inactive.querySelector('.window')).borderColor
          && getComputedStyle(current.querySelector('.range')).backgroundImage === 'none';
      })()`), true, `${width}px only the applicable cancellation window receives the gold highlight`);
      assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('ol li[aria-current="step"] .number')).animationName`), "currentWindowGlow", `${width}px the current cancellation window has a restrained highlight`);
      await browser.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('ol li[aria-current="step"] .number')).animationName`), "none", `${width}px the active-window animation respects reduced motion`);
      await browser.cmd("Emulation.setEmulatedMedia", { features: [] });
      assert.equal(fullRefund.choices.length, 2, `${width}px both eligible settlement options are visible`);
      assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('fieldset label strong')].map(option=>option.textContent)`), ["Full refund", "100% account credit"], `${width}px both choices describe the outcome directly`);
      assert(fullRefund.choices.every(choice => choice.height >= 44 && choice.left >= 0 && choice.right <= width), `${width}px settlement choices remain touch-sized and inside the viewport`);
      assert(await browser.evaluate(`(() => {
        const [refund, credit] = document.querySelectorAll('fieldset label');
        const first = refund.getBoundingClientRect(), second = credit.getBoundingClientRect();
        const beside = first.right <= second.left + 1 && first.top === second.top;
        const stacked = Math.abs(first.bottom - second.top) < 1 && first.left === second.left && first.right === second.right;
        return refund.parentElement === credit.parentElement && (beside || stacked)
          && [refund, credit].every(row => {
            const glyph = row.querySelector('svg').getBoundingClientRect();
            const name = row.querySelector('strong').getBoundingClientRect();
            const radio = row.querySelector('input').getBoundingClientRect();
            return glyph.right < name.left && name.right < radio.left;
          });
      })()`), `${width}px choice rows share one panel with clear glyph, label and radio columns`);
      assert.equal(fullRefund.glyphWidth, undefined, `${width}px the guide has no redundant header artwork`);
      assert(await browser.evaluate(`(() => {
        const card = document.querySelector('[data-testid="renter-cancellation-summary"]');
        const heading = card.querySelector('h3').getBoundingClientRect();
        const choices = card.querySelector('fieldset').getBoundingClientRect();
        const timeline = card.querySelector('ol').getBoundingClientRect();
        const booking = card.querySelector('[data-testid="renter-cancellation-booking-window"]').getBoundingClientRect();
        return heading.bottom <= timeline.top && timeline.bottom <= booking.top && booking.bottom <= choices.top;
      })()`), `${width}px timing windows lead into the booking result and settlement choices`);
      assert.equal(fullRefund.columnCount, width >= 768 ? 3 : 1, `${width}px cancellation windows use equal desktop cards and a mobile stack`);
      if (width < 400) assert.equal(fullRefund.windowMinHeight, "0px", `${width}px cancellation cards do not retain desktop height on phones`);
      if (width < 400) assert(fullRefund.maxWindowHeight <= 170, `${width}px cancellation cards keep compact mobile spacing: ${fullRefund.maxWindowHeight}px`);
      const screenshot = `/tmp/dbc-renter-cancellation-tile-${width}.png`;
      const captured = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      fs.writeFileSync(screenshot, Buffer.from(captured.data, "base64"));
      console.log(`PASS ${width}px full-refund tile; screenshot ${screenshot}`);
      await browser.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await browser.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      assert.equal(await browser.evaluate(`document.activeElement?.type`), "radio", `${width}px Tab reaches the refund choice`);
      assert.equal(await browser.evaluate(`getComputedStyle(document.activeElement).outlineStyle`), "solid", `${width}px keyboard focus stays visible on refund choices`);
      await browser.evaluate(`document.querySelector('fieldset input[type="radio"]').click()`);
      assert.deepEqual(await browser.evaluate(`Array.from(document.querySelectorAll('fieldset input[type="radio"]'), input=>({checked:input.checked,indicator:getComputedStyle(input).backgroundImage.startsWith('radial-gradient')}))`), [{checked:true,indicator:true},{checked:false,indicator:false}], `${width}px only the selected refund choice has a filled indicator`);
      await browser.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await browser.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      assert.match(await browser.evaluate(`document.activeElement?.getAttribute('href') ?? ''`), /^\/legal\/cancellation\?version=/, `${width}px terms follow the applicable choices`);
      assert.equal(await browser.evaluate(`getComputedStyle(document.activeElement).outlineStyle`), "solid", `${width}px the terms link has visible keyboard focus`);

      for (const [kind, expected] of [["store_credit", "100% account credit only"], ["no_refund", "No rental refund or account credit"]]) {
        await browser.evaluate(`window.renderTile(${JSON.stringify(kind)})`);
        for (let attempt = 0; attempt < 50 && !await browser.evaluate(`document.querySelector('ol li[aria-current="step"]')?.dataset.window===${JSON.stringify(kind)}`); attempt++) await wait(20);
        const state = await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="renter-cancellation-summary"]'),active=card.querySelector('ol li[aria-current="step"]'),outcome=active?.querySelector('.window p')?.textContent.trim();return{radios:card.querySelectorAll('input[type="radio"]').length,outcome,marked:!!active}})()`);
        assert.equal(state.radios, 0, `${width}px ${kind} does not expose a refund/credit choice`);
        assert.equal(state.outcome, expected, `${width}px ${kind} shows the correct active-window outcome`);
        assert(state.marked, `${width}px ${kind} marks its current timeline window`);
        assert.match(await browser.evaluate(`document.querySelector('[data-testid="renter-cancellation-summary"]').innerText`), /Refundable security, if any, is settled separately/, `${width}px ${kind} makes clear that refundable security is separate`);
      }
      if (width === 390) {
        await browser.evaluate(`window.renderTile("store_credit", "2026-10-v16")`);
        for(let i=0;i<50&&!await browser.evaluate(`document.querySelector('[data-testid="renter-cancellation-policy-line"]')?.innerText.includes("accepted terms")`);i++)await wait(20);
        assert.match(await browser.evaluate(`document.querySelector('[data-testid="renter-cancellation-summary"]').innerText`), /Refundable security, if any, is settled separately/, "Historic credit-only terms do not imply refundable security is retained");
        for (const [version, expected] of [
          ["2026-11-v21", "More than 7 London calendar days"],
          ["2026-12-v36", "7 or more London calendar days"],
        ]) {
          await browser.evaluate(`window.renderTile("full_refund", ${JSON.stringify(version)})`);
          for(let i=0;i<50&&!await browser.evaluate(`document.querySelector('[data-testid="renter-cancellation-booking-window"]')?.textContent.includes(${JSON.stringify(expected)})`);i++)await wait(20);
          assert.match(await browser.evaluate(`document.querySelector('[data-testid="renter-cancellation-booking-window"]').textContent`),new RegExp(expected));
          assert.equal(await browser.evaluate(`document.querySelector('a[href^="/legal/cancellation"]').getAttribute('href')`),`/legal/cancellation?version=${version}`);
        }
      }
    }
  } finally {
    browser?.close();
    if (chrome.exitCode === null) {
      const exited = new Promise(resolve => chrome.once("exit", resolve));
      try { process.kill(-chrome.pid, "SIGTERM"); } catch { chrome.kill("SIGTERM"); }
      await Promise.race([exited, wait(2000)]);
      if (chrome.exitCode === null) { try { process.kill(-chrome.pid, "SIGKILL"); } catch { chrome.kill("SIGKILL"); } }
      await Promise.race([exited, wait(1000)]);
    }
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
