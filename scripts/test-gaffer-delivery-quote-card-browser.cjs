const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");

const root = path.resolve(__dirname, "..");
const helperSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helperSource.slice(0, helperSource.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-gaffer-delivery-quote-card-"));
  const photoPaths = {
    "/sony-fx3-16-35mm-kit.jpg": path.join(root, "scripts/fixtures/listing-photos/sony-fx3-16-35mm-kit.jpg"),
    "/sony-24-70mm-lens.jpg": path.join(root, "scripts/fixtures/listing-photos/sony-24-70mm-lens.jpg"),
  };
  const entry = `import React from "react";import{createRoot}from"react-dom/client";import{GafferDeliveryQuoteCard}from"./src/components/rentals/GafferDeliveryQuoteCard";const root=createRoot(document.getElementById("root"));const cart=[{listingId:"camera",start:"2035-11-20",end:"2035-11-21",pickupTime:"10:00",returnTime:"17:00"},{listingId:"lens",start:"2035-11-20",end:"2035-11-21",pickupTime:"10:00",returnTime:"17:00"}];window.cart=cart;window.renderDeliveryCard=(quote=window.quote,items=window.cart)=>root.render(<main style={{width:"min(calc(100vw - 16px),900px)",margin:"8px auto"}}><GafferDeliveryQuoteCard quote={quote} cartItems={items}/></main>);window.renderDeliveryCard();`;
  const bundle = await esbuild.build({
    absWorkingDir: root, nodePaths: [path.join(root, "node_modules")],
    stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false,
    outdir: path.join(tmp, "bundle"), platform: "browser", format: "iife", jsx: "automatic",
    loader: { ".css": "local-css" }, tsconfig: path.join(root, "tsconfig.json"),
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "gaffer-delivery-visual-fixture", setup(build) {
      build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next/link", namespace: "fixture" }));
      build.onLoad({ filter: /^next\/link$/, namespace: "fixture" }, () => ({ loader: "jsx", resolveDir: root, contents: `import React from "react";export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}` }));
    } }],
  });
  const js = bundle.outputFiles.find(file => file.path.endsWith(".js"))?.text;
  assert(js, "The production delivery preview card bundles in a browser fixture");
  const globalCss = await postcss([require("@tailwindcss/postcss")({ base: root })]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const styles = bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "";
  const css = `${fs.readFileSync(path.join(root, "src/app/fonts.css"), "utf8")}\n${globalCss.css}\n${styles}\n*{box-sizing:border-box}body{margin:0;background:#101112;color:#f5f2ee;font-family:Inter,Arial,sans-serif}`;
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(js); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
    if (photoPaths[request.url]) { response.setHeader("content-type", "image/jpeg"); return response.end(fs.readFileSync(photoPaths[request.url])); }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(`<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><div id="root"></div><script>window.quote={postcode:"SW1A 1AA",preferredLeg:"one_way",oneWayTotal:18,roundTripTotal:36,timedPricing:true,vehicleLabel:"Small car courier",groups:[{start:"2035-11-20",end:"2035-11-21",oneWay:18,roundTrip:36}],items:[{listingId:"camera",title:"Sony FX3 camera with 16–35mm lens",slug:"sony-fx3-camera",image:"/sony-fx3-16-35mm-kit.jpg",imageSources:["/sony-fx3-16-35mm-kit.jpg"],start:"2035-11-20",end:"2035-11-21"},{listingId:"lens",title:"Sony 24–70mm cinema lens",slug:"sony-24-70mm-lens",image:"/sony-24-70mm-lens.jpg",imageSources:["/sony-24-70mm-lens.jpg"],start:"2035-11-20",end:"2035-11-21"}],basketFingerprint:JSON.stringify([["camera","2035-11-20","2035-11-21","10:00","17:00"],["lens","2035-11-20","2035-11-21","10:00","17:00"]])};window.errors=[];window.addEventListener("error",event=>window.errors.push(event.message))</script><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-gaffer-delivery-chrome-"));
  const chrome = spawn(process.env.CHROME_BIN || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore" });
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port, "Headless Chrome starts for the local card fixture");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect();
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    for (const width of [320, 390, 768, 1280, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: width < 400 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 768 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`!!document.querySelector('[data-testid="gaffer-delivery-quote-card"]')`); attempt++) await wait(50);
      await browser.evaluate("document.fonts.ready");
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`[...document.querySelectorAll('[data-testid="gaffer-delivery-item"] img')].filter(image => image.complete && image.naturalWidth > 100).length === 2`); attempt++) await wait(50);
      const state = await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-delivery-quote-card"]'),photos=[...card.querySelectorAll('[data-testid="gaffer-delivery-item"] img')],featured=[...card.querySelectorAll('[data-featured="true"]')],links=[...card.querySelectorAll('[data-testid^="gaffer-delivery-continue-"]')],terms=card.querySelector('[data-testid="gaffer-delivery-terms-link"]');return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,card:card.getBoundingClientRect().toJSON(),photos:photos.map(image=>({src:image.getAttribute('src'),width:image.naturalWidth,height:image.naturalHeight,complete:image.complete,renderedWidth:image.getBoundingClientRect().width})),featuredCount:featured.length,featuredPhotoWidth:featured[0]?.querySelector('img')?.getBoundingClientRect().width,headerPriceCount:card.querySelectorAll('[data-testid="gaffer-delivery-selected-price"]').length,links:links.map(link=>({label:link.getAttribute('aria-label'),href:link.getAttribute('href'),height:link.getBoundingClientRect().height})),terms:terms?{href:terms.getAttribute('href'),target:terms.getAttribute('target'),height:terms.getBoundingClientRect().height,text:terms.innerText}:null,termsCount:card.querySelectorAll('[data-testid="gaffer-delivery-terms-link"]').length,aperture:!!card.querySelector('[data-testid="chat-aperture-orbit"]'),requested:card.innerText.includes('Requested'),text:card.innerText,preferredLeg:window.quote.preferredLeg,prices:card.innerText.includes('£18')&&card.innerText.includes('£36'),disclaimer:card.querySelector('[data-testid="gaffer-delivery-quote-disclaimer"]')?.innerText,errors:window.errors};})()`);
      assert.equal(state.documentWidth <= width && state.card.right <= width, true, `${width}px card fits without horizontal clipping: ${JSON.stringify(state)}`);
      assert.equal(state.photos.length, 2, `${width}px shows actual photos for each selected item`);
      assert(state.photos.every(photo => photo.complete && photo.width > 100 && photo.height > 100), `${width}px listing photos load: ${JSON.stringify(state.photos)}`);
      assert.equal(state.featuredCount, 1, `${width}px has one lead listing image, without duplicating any rental item`);
      assert(state.featuredPhotoWidth >= 100, `${width}px lead photo has enough visual weight: ${JSON.stringify(state)}`);
      assert.equal(state.headerPriceCount, 0, `${width}px shows each route price only beside its own option`);
      assert.equal(await browser.evaluate(`(() => {
        const options = document.querySelector('[data-testid="gaffer-delivery-options"]');
        const lead = document.querySelector('[data-featured="true"]');
        const dates = document.querySelector('[data-testid="gaffer-delivery-rental-dates"]');
        const items = document.querySelector('[data-testid="gaffer-delivery-items-panel"]');
        return options.getBoundingClientRect().bottom <= dates.getBoundingClientRect().top &&
          dates.getBoundingClientRect().bottom <= items.getBoundingClientRect().top &&
          items.contains(lead) && items.querySelectorAll('article').length === 2 && !items.textContent.includes('20 Nov');
      })()`), true, `${width}px places the route prices above shared dates and both photos in a single rental kit group`);
      assert(state.links.length === 2 && state.links.every(link => link.height >= 44), `${width}px both checkout options have a comfortable tap target`);
      assert(state.links.some(link => link.href.includes("deliveryLegs=one_way") && link.href.includes("deliveryPostcode=SW1A1AA")), `${width}px one-way selection carries only route and postcode into checkout`);
      assert(state.links.some(link => link.href.includes("deliveryLegs=round_trip") && link.href.includes("deliveryPostcode=SW1A1AA")), `${width}px round-trip selection carries only route and postcode into checkout`);
      assert(/selected/i.test(state.text) && state.prices && /confirms.*address.*availability/i.test(state.disclaimer), `${width}px price preview, renter preference and recheck boundary are clear: ${JSON.stringify(state)}`);
      assert.equal(await browser.evaluate(`(()=>{const dates=document.querySelector('[data-testid="gaffer-delivery-rental-dates"]');return dates&&/Pickup/.test(dates.textContent)&&/Return/.test(dates.textContent)&&/20 Nov/.test(dates.textContent)&&/21 Nov/.test(dates.textContent)})()`), true, `${width}px shows the rental pickup and return dates beside delivery choices`);
      await browser.evaluate(`window.renderDeliveryCard({...window.quote,items:window.quote.items.map(item=>({...item,pickupTime:'10:00',returnTime:'17:00'}))})`);
      const dateSummary = `document.querySelector('[data-testid="gaffer-delivery-rental-dates"]').innerText`;
      for (let attempt = 0; attempt < 20 && !await browser.evaluate(`${dateSummary}.includes('10:00')`); attempt++) await wait(50);
      assert.match(await browser.evaluate(dateSummary), /Pickup\s+20 Nov\s+10:00\s+Return\s+21 Nov\s+17:00\s+London time/, `${width}px shows shared quoted pickup and return times once, with the time zone`);
      assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="gaffer-delivery-items-panel"]').innerText`), /10:00|17:00/, "Shared times are not repeated on each item");
      if (width === 320 || width === 1280) {
        const timedCapture = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
        fs.writeFileSync(`/tmp/dbc-gaffer-delivery-shared-times-${width}.png`, Buffer.from(timedCapture.data, "base64"));
      }
      await browser.evaluate(`window.renderDeliveryCard()`);
      for (let attempt = 0; attempt < 20 && await browser.evaluate(`${dateSummary}.includes('10:00')`); attempt++) await wait(50);
      assert.doesNotMatch(await browser.evaluate(dateSummary), /10:00|17:00|London time/, "Legacy quote items without times remain date-only");
      assert(state.terms && state.terms.href.startsWith("/legal/delivery-disclaimer?version=") && state.terms.target === "_blank" && state.terms.height >= 44, `${width}px full delivery terms are a visible, keyboard-accessible link with a comfortable tap target`);
      assert.equal(state.termsCount, 1, `${width}px shows one full-terms action`);
      assert(state.aperture && /do not set it up/i.test(state.text), `${width}px custom Gaffer aperture and no-setup boundary are visible`);
      assert.deepEqual(state.errors, [], `${width}px has no browser runtime errors`);
      const screenshot = `/tmp/dbc-gaffer-delivery-quote-${width}.png`;
      const captured = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      fs.writeFileSync(screenshot, Buffer.from(captured.data, "base64"));
      console.log(`PASS Gaffer delivery card ${width}px; screenshot ${screenshot}`);
      await browser.evaluate(`(()=>{
        const [camera,lens]=window.quote.items, [cameraLine,lensLine]=window.cart;
        const differentTime={...cameraLine,pickupTime:'13:00'};
        const repeated=Array.from({length:8},()=>cameraLine);
        const lines=[...repeated,lensLine,differentTime];
        const basketFingerprint=JSON.stringify(lines.map(line=>[line.listingId,line.start,line.end,line.pickupTime,line.returnTime]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))));
        window.renderDeliveryCard({...window.quote,basketFingerprint,items:[
          ...repeated.map(line=>({...camera,pickupTime:line.pickupTime,returnTime:line.returnTime})),
          {...lens,pickupTime:lensLine.pickupTime,returnTime:lensLine.returnTime},
          {...camera,pickupTime:differentTime.pickupTime,returnTime:differentTime.returnTime},
        ]},lines);
      })()`);
      const quantitySummary = `(()=>{const card=document.querySelector('[data-testid="gaffer-delivery-quote-card"]');return{
        rows:[...card.querySelectorAll('[data-testid="gaffer-delivery-item"]')].map(row=>({
          text:row.innerText,src:row.querySelector('img')?.getAttribute('src'),
          quantity:row.querySelector('[data-testid="gaffer-delivery-item-quantity"]')?.innerText??null,
        })),choices:card.querySelectorAll('[data-testid^="gaffer-delivery-continue-"]').length,
        overflow:document.documentElement.scrollWidth>innerWidth,
      }})()`;
      for (let attempt=0;attempt<60&&!await browser.evaluate(`(${quantitySummary}).rows.length===3`);attempt++) await wait(50);
      const quantity = await browser.evaluate(quantitySummary);
      assert.equal(quantity.rows.length,3,`${width}px groups repeated lines before limiting displayed photos`);
      assert.deepEqual(quantity.rows.map(row=>row.quantity),["×8",null,null]);
      assert.equal(quantity.rows[1].src,"/sony-24-70mm-lens.jpg",`${width}px other gear retains its real photo`);
      assert.match(quantity.rows[0].text,/20 Nov, 10:00.*21 Nov, 17:00/);
      assert.match(quantity.rows[2].text,/20 Nov, 13:00.*21 Nov, 17:00/);
      assert(quantity.choices===2&&!quantity.overflow,`${width}px grouping preserves both delivery options and responsive layout`);
      if(width===320||width===1280){
        const snapshot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:true});
        fs.writeFileSync(`/tmp/dbc-gaffer-delivery-quantity-${width}.png`,Buffer.from(snapshot.data,"base64"));
      }
      await browser.evaluate(`window.renderDeliveryCard()`);
      if (width === 320) {
        await browser.evaluate(`window.renderDeliveryCard({...window.quote,items:[
          {...window.quote.items[0],image:null},
          {...window.quote.items[1],image:'/missing-listing-primary.jpg'},
        ]})`);
        const photosRecovered = `[...document.querySelectorAll('[data-testid="gaffer-delivery-item"] img')].map(img=>({
          path:new URL(img.src).pathname,loaded:img.complete&&img.naturalWidth>100,
        }))`;
        for (let attempt = 0; attempt < 60 && !await browser.evaluate(`(${photosRecovered}).filter(img=>img.loaded).length===2`); attempt++) await wait(50);
        assert.deepEqual(await browser.evaluate(photosRecovered), [
          { path: "/sony-fx3-16-35mm-kit.jpg", loaded: true },
          { path: "/sony-24-70mm-lens.jpg", loaded: true },
        ], "Photo arrays display without a primary and recover a broken primary using the first alternate");
        const recoveryScreenshot = await browser.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync("/tmp/dbc-gaffer-delivery-quote-photo-recovery-320.png", Buffer.from(recoveryScreenshot.data, "base64"));
        await browser.evaluate(`window.renderDeliveryCard({...window.quote,items:[{...window.quote.items[0],image:null,imageSources:[]},window.quote.items[1]]})`);
        assert.match(await browser.evaluate(`document.querySelector('[data-featured="true"]').innerText`), /Listing photo unavailable/,
          "A listing without any sourced photo gets an explicit fallback");
        await browser.evaluate(`window.renderDeliveryCard({...window.quote,oneWayTotal:18.5})`);
        assert.match(await browser.evaluate(`document.querySelector('[data-testid="gaffer-delivery-continue-one_way"]').innerText`),/£18\.50/, "Fractional quotes keep the exact displayed price");
        await browser.evaluate(`window.renderDeliveryCard({...window.quote,groups:[...window.quote.groups,{start:'2035-11-22',end:'2035-11-23',oneWay:10,roundTrip:20}],items:[window.quote.items[0],{...window.quote.items[1],start:'2035-11-22',end:'2035-11-23'}]})`);
        assert.match(await browser.evaluate(`document.querySelector('[data-testid="gaffer-delivery-items-panel"]').innerText`), /22 Nov.*23 Nov/, "Distinct rental periods retain dates on each listing");
        await browser.evaluate(`window.renderDeliveryCard(window.quote,[...window.cart,{listingId:'new-item',start:'2035-11-20',end:'2035-11-21'}])`);
        assert.match(await browser.evaluate(`document.querySelector('[data-testid="gaffer-delivery-quote-card"]').innerText`), /basket has changed/i, "stale basket suppresses the previously quoted totals");
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="gaffer-delivery-quote-card"]').innerText.includes('£18')`), false, "stale quote amount is not shown");
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="gaffer-delivery-quote-card"] a[href="/checkout"]')?.textContent.includes('fresh price')`), true, "stale quote offers a clean checkout recheck");
      }
    }
  } finally {
    browser?.close();
    if (chrome.exitCode === null) { try { chrome.kill("SIGTERM"); } catch {} await wait(500); if (chrome.exitCode === null) { try { chrome.kill("SIGKILL"); } catch {} } }
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
