const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");
const helpers = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helpers.slice(0, helpers.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const root = path.resolve(__dirname, "..");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-rental-reminder-card-"));
  const entry = `import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {AutomatedRentalMessageCard} from './src/components/rentals/AutomatedRentalMessageCard';
    import {ChatAperture} from './src/components/rentals/ChatAperture';
    function Message({children}){const confirmation=children.props.kind==="confirmation";return <article data-testid="automated-chat-row" className="flex min-w-0 items-start gap-2 sm:gap-3">{confirmation&&<div data-testid="outer-gaffer-brand" className="flex w-8 shrink-0 items-start justify-center pt-1 sm:w-16"><span className="sm:hidden"><ChatAperture small/></span><span className="hidden sm:block"><ChatAperture compact/></span></div>}<div className="min-w-0 flex-1"><header className="mb-1 flex items-baseline gap-2 text-[11px] text-white/75">{confirmation&&<strong className="font-semibold">Gaffer</strong>}<time className="text-[10px] text-white/45">4:18 PM</time></header>{children}</div></article>}
    function App(){return <main style={{width:'min(100%, 960px)',margin:'0 auto',padding:16,boxSizing:'border-box',display:'grid',gap:20}}>
      <Message><AutomatedRentalMessageCard eyebrow="Pickup reminder" title="Your pickup is coming up" status="1 hour before pickup" tone="neutral" kind="reminder" reminderType="pickup" onReply={()=>window.replyCount++}><p>Scheduled pickup: 10:00 London time. If plans change, message us now.</p></AutomatedRentalMessageCard></Message>
      <Message><AutomatedRentalMessageCard eyebrow="Mid-rental check-in" title="How is everything going?" status="Halfway through" tone="neutral" kind="reminder" reminderType="halfway"><p>Any issues with the gear so far? Reply here if you need help.</p></AutomatedRentalMessageCard></Message>
      <Message><AutomatedRentalMessageCard eyebrow="Return reminder" title="Return checklist" status="1 hour before return" tone="neutral" kind="reminder" reminderType="return" checklist={['Pack the rental items and included accessories.','Use supplied cases and padding where provided.','Return everything at the confirmed time and handover point.']}><p>Your return is scheduled for the time in your booking. Please return the items at the confirmed handover point.</p></AutomatedRentalMessageCard></Message>
      <Message><AutomatedRentalMessageCard eyebrow="Rental confirmed" title="Your booking is confirmed" status="Confirmed" tone="success" kind="confirmation" items={[{title:'Sony FX3 with 16–35mm GM Lens',qty:1,heroImage:'/fixtures/sony-fx3-16-35mm-kit.jpg'},{title:'Sony 24–70mm GM + variable ND',qty:1,heroImage:'/fixtures/sony-24-70mm-lens.jpg'}]} itemCount={2}><p>Pickup: The Grand Building, Trafalgar Square, London WC2N 5EJ. Meet outside Waterstones at your confirmed time.</p></AutomatedRentalMessageCard></Message>
    </main>}
    createRoot(document.getElementById('root')).render(<App/>);`;
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" },
    bundle: true,
    write: false,
    outdir: path.join(directory, "out"),
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    loader: { ".css": "local-css" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const tailwind = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const css = `${fs.readFileSync(path.join(root, "src/app/fonts.css"), "utf8")}\n${tailwind.css}\n${bundle.outputFiles.find((file) => file.path.endsWith(".css"))?.text ?? ""}`;
  const script = bundle.outputFiles.find((file) => file.path.endsWith(".js"))?.text;
  assert(script, "the reminder-card fixture bundles the runtime component");

  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(script); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
    if (request.url === "/fixtures/sony-fx3-16-35mm-kit.jpg" || request.url === "/fixtures/sony-24-70mm-lens.jpg") { response.setHeader("content-type", "image/jpeg"); return response.end(fs.readFileSync(path.join(root, "scripts/fixtures/listing-photos", path.basename(request.url)))); }
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(root, "public", request.url))); }
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><html class="font-sans"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/style.css"></head><body style="margin:0;background:#101112;color:#f5f2ee;font-family:Inter,Arial,sans-serif"><div id="root"></div><script>window.replyCount=0</script><script src="/bundle.js"></script>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-reminder-chrome-"));
  const attached = Boolean(process.env.DBC_CDP_URL);
  const chrome = attached ? null : spawn(process.env.CHROME_BIN || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  let client;
  try {
    let port = attached ? new URL(process.env.DBC_CDP_URL).port : "";
    for (let attempt = 0; !port && attempt < 100; attempt++) {
      try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; }
      catch { await wait(100); }
    }
    assert(port, "temporary Chrome starts for the local visual regression");
    if (!attached) process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect("about:blank");
    await client.cmd("Page.enable");
    const url = `http://127.0.0.1:${server.address().port}/`;

    for (const viewport of [
      { width: 320, height: 900, mobile: true },
      { width: 390, height: 900, mobile: true },
      { width: 500, height: 900, mobile: true },
      { width: 768, height: 960, mobile: true },
      { width: 1280, height: 960, mobile: false },
      { width: 1440, height: 1000, mobile: false },
    ]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.mobile });
      await client.cmd("Page.navigate", { url });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelectorAll('[data-testid="automated-rental-message-card"]').length===4`); attempt++) await wait(50);
      await client.evaluate(`document.querySelector('[data-message-kind="confirmation"]')?.scrollIntoView({block:'center'})`);
      for (let attempt = 0; attempt < 40 && !await client.evaluate(`(()=>{const images=[...document.querySelectorAll('[data-message-kind="confirmation"] img[alt$="listing photo"]')];return images.length===2&&images.every(img=>img.complete&&img.naturalWidth>0)})()`); attempt++) await wait(50);
      const layout = await client.evaluate(`(()=>{
        const cards=[...document.querySelectorAll('[data-testid="automated-rental-message-card"][data-message-kind="reminder"]')];
        const confirmation=document.querySelector('[data-testid="automated-rental-message-card"][data-message-kind="confirmation"]'),confirmationRow=confirmation?.closest('[data-testid="automated-chat-row"]');
        return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,confirmation:confirmation&&{text:confirmation.innerText,box:(()=>{const r=confirmation.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width}})(),innerMark:confirmation.querySelector('[data-testid="automated-message-aperture"]')!==null,outerMarks:[...(confirmationRow?.querySelectorAll('[data-testid="chat-aperture-blades"]')??[])].filter(node=>node.getClientRects().length>0).length,listingPhotos:[...confirmation.querySelectorAll('img[alt$="listing photo"]')].map(img=>({loaded:img.complete&&img.naturalWidth>0,width:img.getBoundingClientRect().width,height:img.getBoundingClientRect().height,alt:img.alt}))},cards:cards.map(card=>{
          const box=card.getBoundingClientRect(),row=card.closest('[data-testid="automated-chat-row"]'),brand=card.querySelector('[data-testid="reminder-artwork"]'),brandBox=brand.getBoundingClientRect(),headingEl=card.querySelector('h4'),heading=headingEl.getBoundingClientRect();
          const aperture=Math.max(0,...[...brand.querySelectorAll('[data-testid="chat-aperture-blades"]')].map(node=>node.getBoundingClientRect().width));
          const eyebrow=card.querySelector('[data-testid="reminder-eyebrow"]'),timing=card.querySelector('[data-testid="reminder-timing"]'),timingIcon=timing?.parentElement.previousElementSibling.querySelector('svg'),bodyNode=card.querySelector('[data-testid="reminder-message-copy"]');
          const timingBox=timing?.getBoundingClientRect(),timingIconBox=timingIcon?.getBoundingClientRect(),bodyBox=bodyNode?.getBoundingClientRect();
          return {kind:card.dataset.reminderType,text:card.innerText,title:headingEl.innerText,rowText:row.innerText,box:{left:box.left,right:box.right,width:box.width},brand:{left:brandBox.left,right:brandBox.right,width:brandBox.width},eyebrow:eyebrow&&{text:eyebrow.innerText,border:getComputedStyle(eyebrow).borderWidth},heading:{left:heading.left,right:heading.right,top:heading.top,bottom:heading.bottom},timing:timingBox&&{top:timingBox.top,bottom:timingBox.bottom,height:timingBox.height,iconWidth:timingIconBox?.width,text:timing.innerText},bodyTop:bodyBox?.top,scroll:card.scrollWidth,client:card.clientWidth,overflow:[...card.querySelectorAll('*')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>({tag:el.tagName,test:el.dataset.testid,cls:String(el.className).slice(0,100),scroll:el.scrollWidth,client:el.clientWidth})),checklist:card.querySelectorAll('[data-testid="rental-return-checklist-item"]').length,checkGlyphs:[...card.querySelectorAll('[data-testid="rental-return-checklist-item"] svg')].length,aperture,brandCount:row.querySelectorAll('[data-testid="outer-gaffer-brand"]').length,apertureCount:card.querySelectorAll('[data-testid="chat-aperture-blades"]').length,checklistLayout:[...card.querySelectorAll('[data-testid="rental-return-checklist-item"]')].map(li=>({top:li.getBoundingClientRect().top,bottom:li.getBoundingClientRect().bottom,border:getComputedStyle(li).borderWidth}))};
        })};
      })()`);
      assert(layout.documentWidth <= viewport.width, `all three reminder cards fit within the ${viewport.width}px viewport`);
      assert.deepEqual(layout.cards.map(({ kind }) => kind), ["pickup", "halfway", "return"], `the three reminder message types are rendered at ${viewport.width}px`);
      assert(layout.confirmation && layout.confirmation.text.includes("Your booking is confirmed") && !layout.confirmation.innerMark && layout.confirmation.outerMarks === 1, `booking confirmation uses the single outer Gaffer brand at ${viewport.width}px: ${JSON.stringify(layout.confirmation)}`);
      assert(layout.confirmation.box.left >= 0 && layout.confirmation.box.right <= viewport.width + 1, `booking confirmation remains inside the ${viewport.width}px viewport`);
      assert.equal(layout.confirmation.listingPhotos.length, 2, `booking confirmation shows each selected listing photo at ${viewport.width}px`);
      const minimumPhotoWidth = viewport.width < 400 ? 100 : 150;
      assert(layout.confirmation.listingPhotos.every(({ loaded, width, height }) => loaded && width >= minimumPhotoWidth && height >= minimumPhotoWidth * .72), `booking confirmation uses readable real listing images without clipping at ${viewport.width}px: ${JSON.stringify(layout.confirmation.listingPhotos)}`);
      for (const card of layout.cards) {
        assert(card.box.left >= 0 && card.box.right <= viewport.width + 1, `${card.kind} card remains inside viewport at ${viewport.width}px: ${JSON.stringify(card.box)}`);
        assert(card.scroll <= card.client + 1, `${card.kind} copy has no internal horizontal clipping at ${viewport.width}px: ${JSON.stringify(card)}`);
        assert(card.heading.left >= card.box.left + 12, `${card.kind} heading clears the card inset at ${viewport.width}px`);
        assert(card.eyebrow?.text && Number.parseFloat(card.eyebrow.border) > 0, `${card.kind} has a distinct frosted category label at ${viewport.width}px`);
        assert(card.timing && card.timing.top >= card.heading.bottom - 1 && card.timing.iconWidth >= 19, `${card.kind} places a readable time cue below its heading at ${viewport.width}px`);
        assert(card.bodyTop >= (card.timing?.bottom ?? card.heading.bottom) - 1, `${card.kind} separates message copy from the heading and timing at ${viewport.width}px`);
        assert(card.rowText.includes("Gaffer") && card.aperture >= (viewport.width >= 768 ? 55 : 32) && card.brandCount === 0 && card.apertureCount === 1, `${card.kind} has one Gaffer identity inside the reminder at ${viewport.width}px: ${JSON.stringify(card)}`);
        assert(card.brand.right < card.heading.left, `${card.kind} uses the reference’s left aperture placement at ${viewport.width}px`);
      }
      const returnCard = layout.cards.find(({ kind }) => kind === "return");
      assert.equal(returnCard.checklist, 3, `the return reminder preserves its three checklist steps at ${viewport.width}px`);
      assert.equal(returnCard.checkGlyphs, 3, `each checklist step has a custom check glyph at ${viewport.width}px`);
      assert(returnCard.checklistLayout.every((row, i, rows) => Number.parseFloat(row.border) > 0 && (i === 0 || row.top - rows[i - 1].bottom >= 5)), `checklist steps are individually framed at ${viewport.width}px`);
      assert.match(returnCard.text, /1 hour before return/);
      assert.equal(layout.cards.find(({ kind }) => kind === "pickup").timing.text, "10:00 London time");
      assert.equal(layout.cards.find(({ kind }) => kind === "pickup").title, "Your pickup is coming up");
      assert.match(layout.cards.find(({ kind }) => kind === "halfway").text, /Halfway through/);
      if ([320, 390, 500, 768, 1280, 1440].includes(viewport.width)) {
        const screenshot = await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
        fs.writeFileSync(`/tmp/dbc-chat-reminder-cards-${viewport.width}.png`, Buffer.from(screenshot.data, "base64"));
      }
      if (viewport.width === 390) {
        await client.evaluate(`document.querySelector('[data-testid="reminder-reply-button"]').click()`);
        assert.equal(await client.evaluate(`window.replyCount`), 1, "the pickup reminder reply action invokes its wired callback");
        const motionName = await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="chat-aperture-orbit"]')).animationName`);
        assert.notEqual(motionName, "none", "the aperture orbit animates when motion is enabled");
        await client.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        const reducedName = await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="chat-aperture-orbit"]')).animationName`);
        assert.equal(reducedName, "none", "the aperture orbit respects reduced-motion preference");
      }
      console.log(`PASS ${viewport.width}px reminder/confirmation cards: ${layout.cards.map(({ kind, box }) => `${kind} ${Math.round(box.width)}px`).join(", ")}; listing photos, single Gaffer rail, checklist, timing and spacing`);
    }
  } finally {
    if (client) { try { client.close(); } catch { /* The local CDP connection is already gone. */ } }
    if (chrome) {
      await new Promise((resolve) => {
        if (chrome.exitCode !== null || chrome.signalCode !== null) return resolve();
        const finish = () => { clearTimeout(forceKill); clearTimeout(timeout); resolve(); };
        chrome.once("exit", finish);
        chrome.kill("SIGTERM");
        const forceKill = setTimeout(() => { if (chrome.exitCode === null && chrome.signalCode === null) chrome.kill("SIGKILL"); }, 1500);
        const timeout = setTimeout(finish, 3000);
      });
    }
    server.close();
    await wait(250);
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
