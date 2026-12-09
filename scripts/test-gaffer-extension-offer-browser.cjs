const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const esbuild = require("esbuild");
const postcss = require("postcss");
const { spawn } = require("node:child_process");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const photos = {
  camera: "https://hygglo.imgix.net/products/73d7d0_sony-fx-3-4k-mirrorless-full-frame-cinema-camera-audio-handle-24-70mm-f28-g-master-zoom-lens-set-gmaster-g-master-sony-fx3-fx3-a7siii-a7s-iii-a7-siii-alpha-camera-cannon-nikon-fuji.jpg?cs=strip&fm=pjpg&q=70",
  lens: "https://hygglo.imgix.net/fat-llama/products/gmaster-lens-sony-2470mm-f28-21919134.jpeg?cs=strip&fm=pjpg&q=70",
  alternative: "https://hygglo.imgix.net/products/73d7d0_sony-fx-3-4k-mirrorless-full-frame-cinema-camera-audio-handle-24-70mm-f28-g-master-zoom-lens-set-gmaster-g-master-sony-fx3-fx3-a7siii-a7s-iii-a7-siii-alpha-camera-cannon-nikon-fuji.jpg?cs=strip&fm=pjpg&q=70",
};

(async () => {
  const root = path.resolve(__dirname, "..");
const entry = `import React,{useState}from'react';
import{createRoot}from'react-dom/client';
import{GafferExtensionOfferCard}from'./src/components/rentals/GafferExtensionOfferCard';
const root=createRoot(document.getElementById('root'));
function Fixture(){const[offer,setOffer]=useState(window.fixture.offer);window.renderOffer=setOffer;return <GafferExtensionOfferCard offer={offer} bookingId="booking-camera" bookingItems={window.fixture.bookingItems} legacy={!offer.quoteStatus&&!offer.availableIndexes&&!offer.unavailableItems} />}
root.render(<Fixture/>);`;
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" },
    bundle: true,
    write: false,
    outdir: path.join(root, ".tmp-gaffer-extension-offer-test"),
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    loader: { ".css": "local-css" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const offer = {
    version: 1,
    bookingId: "booking-camera",
    quoteStatus: "partial",
    extraDays: 2,
    total: 24.68,
    benefit: { label: "Encore member saving", saving: 2.74 },
    availableIndexes: [0],
    items: [{ index: 0, listingId: "camera-listing", slug: "sony-fx3", title: "Sony FX3 camera | tags: camera video", qty: 1, originalEnd: Date.UTC(2030, 0, 4), originalReturnTime: "17:00", proposedEnd: Date.UTC(2030, 0, 6), days: 2, dailyRate: 13.71, lineTotal: 24.68, imageSources: [photos.camera], availability: "available" }],
    unavailableItems: [{ index: 1, title: "Sony 24–70mm lens | tags: zoom lens", qty: 1, originalEnd: Date.UTC(2030, 0, 4), originalReturnTime: "17:00", reason: "Already booked for the extra dates", alternatives: [{ listingId: "fx6-listing", slug: "sony-fx6", title: "Sony FX6 camera | tags: cinema camera", qty: 1, imageSources: [photos.alternative], days: 2, dailyRate: 40, total: 80, availability: "available", informationalOnly: true }] }],
    approvalRequired: true,
    paymentLinkAfterApprovalOnly: true,
    datesChanged: false,
  };
  const globalCss = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const css = `${fs.readFileSync(path.join(root, "src/app/fonts.css"), "utf8")}\n${globalCss.css}\n${bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? ""}`;
  const script = bundle.outputFiles.find(file => file.path.endsWith(".js"))?.text;
  assert(script, "the real Gaffer offer card bundles");
  const server = http.createServer((request, response) => {
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(root, "public", request.url))); }
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(script); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
    response.setHeader("content-type", "text/html");
    response.end(`<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><html class="inter_c15e96cb-module__0bjUvq__variable"><body class="font-sans" style="margin:0;background:#101112;color:#eee"><main style="max-width:760px;margin:24px auto;padding:12px"><div id="root"></div></main><script>window.fixture={offer:${JSON.stringify(offer)},bookingItems:[{index:0,title:'Sony FX3 camera',imageSources:[${JSON.stringify(photos.camera)}]},{index:1,title:'Sony 24–70mm lens',imageSources:[${JSON.stringify(photos.lens)}]}]};window.requests=0;window.requestDetails=null;window.prefill='';window.addEventListener('dbc:open-rental-extension',event=>{window.requests++;window.requestDetails=event.detail});window.addEventListener('dbc:prefill-rental-message',event=>window.prefill=event.detail?.text??'');window.addEventListener('error',event=>(window.errors??=[]).push(event.message))</script><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-gaffer-extension-offer-"));
  const attachedBrowser = !!process.env.DBC_CDP_URL;
  const chrome = attachedBrowser ? null : spawn(process.env.CHROME_BIN || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${process.env.CHROME_DEBUG_PORT || "0"}`, `--user-data-dir=${profile}`], { stdio: "ignore" });
  let client;
  try {
    let port = process.env.CHROME_DEBUG_PORT || (attachedBrowser ? new URL(process.env.DBC_CDP_URL).port : undefined);
    for (let attempt = 0; !port && attempt < 100; attempt++) { try { port = fs.readFileSync(`${profile}/DevToolsActivePort`, "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port);
    if (!attachedBrowser) process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="gaffer-extension-card"]')`); attempt++) await wait(50);
    await client.evaluate(`document.fonts.ready`);
    assert.equal(await client.evaluate(`location.pathname`), "/", "the explicit local extension-card fixture route is loaded");
    assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="gaffer-extension-card"]')).fontFamily`), /Inter/, "the card uses the site sans font role");
    assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`), true, "the vendored Inter face is loaded");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]')?.textContent.includes('£24.68')`), true, "the extension estimate shows the server-priced total");
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').textContent`),/tags:/i,'Search tags are hidden from extension cards');
    assert(await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="gaffer-extension-card"] img')).every(image=>!image.alt.includes('tags:'))`),'Image descriptions use clean names');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]')?.textContent.includes('Encore member saving')&&document.querySelector('[data-testid="gaffer-extension-card"]')?.textContent.includes('£2.74')`), true, "the server-computed member benefit is visible");
    await client.evaluate(`window.fixture.bookingItems=[{index:0,title:'Fallback camera',imageSources:[],heroImage:${JSON.stringify(photos.camera)}},{index:1,title:'Fallback lens',imageSources:[],heroImage:${JSON.stringify(photos.lens)}}];window.renderOffer({quoteStatus:'partial',total:7,availableItems:[{index:0,title:'Fallback camera',imageSources:[],heroImage:${JSON.stringify(photos.camera)},lineTotal:7}],unavailableItems:[{index:1,title:'Fallback lens',imageSources:[],originalEnd:${Date.UTC(2030,0,4)},originalReturnTime:'17:00'}]})`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-available-items"] img')?.getAttribute('src')`), photos.camera, "an available listing falls back to its real hero image when imageSources is empty");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"] img')?.getAttribute('src')`), photos.lens, "an unavailable booked item falls back to its real booked hero image");
    await client.evaluate(`window.fixture.bookingItems=[{index:0,title:'Sony FX3 camera',imageSources:[${JSON.stringify(photos.camera)}]},{index:1,title:'Sony 24–70mm lens',imageSources:[${JSON.stringify(photos.lens)}]}];window.renderOffer(window.fixture.offer)`);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="extension-offer-available-items"] [data-offer-status="available"]').length`), 1, "only the available listing is presented as extendable");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]')?.textContent.includes('Return as planned · 4 Jan 2030 · 17:00')`), true, "the unavailable item keeps its original return deadline explicit");
    await client.evaluate(`window.renderOffer({quoteStatus:'available',availableItems:[{index:0,listingId:'camera-listing',title:'Camera',qty:1,originalEnd:${Date.UTC(2030,0,4)},originalReturnTime:'17:00',proposedEnd:${Date.UTC(2030,0,6)}}],availableIndexes:[0],notSelectedItems:[{index:1,listingId:'lens-listing',title:'Lens',qty:1,originalEnd:${Date.UTC(2030,0,5)},originalReturnTime:'16:00'}]})`);
    const notSelected=await client.evaluate(`document.querySelector('[data-testid="extension-offer-not-selected-items"]')?.textContent`);
    assert.match(notSelected,/Not selected/);assert.match(notSelected,/Return as planned · 5 Jan 2030 · 16:00/);assert.doesNotMatch(notSelected,/Unavailable|Available when checked/);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').textContent`),/See your rental for the latest deadlines/);
    await client.evaluate(`window.renderOffer(window.fixture.offer)`);
    await client.evaluate(`window.renderOffer({quoteStatus:'unavailable',unavailableItems:[{index:1,title:'Lens',reason:'Choose between 1 and 30 extra days.'}]})`);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').textContent`), /Availability not confirmed/,'A failed quote does not claim that inventory is unavailable');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').textContent`), /No items available/,'A duration or booking validation error is not a stock result');
    await client.evaluate(`window.renderOffer({quoteStatus:'partial',availableItems:[],unavailableItems:[{index:1,title:'Lens',selectionConflict:true,originalEnd:${Date.UTC(2030,0,4)},originalReturnTime:'17:00'}]})`);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]').textContent`), /Choose one item at a time/, 'A selection conflict tells the renter what to do');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]').textContent`), /Return as planned/, 'The original return deadline remains clear');
    await client.evaluate(`window.renderOffer({quoteStatus:'partial',availableItems:[],unavailableItems:[{index:1,title:'Lens',originalEnd:'2030-02-30',originalReturnTime:'25:90'}]})`);
    const invalidDeadline = await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]')?.textContent`);
    assert.match(invalidDeadline, /Return as planned · original return date/, 'An invalid original date must not become a different calendar date');
    assert.doesNotMatch(invalidDeadline, /2 Mar 2030|25:90/, 'An invalid date or time is never displayed as a real return deadline');
    await client.evaluate(`window.renderOffer(window.fixture.offer)`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]')?.textContent.includes('Sony FX6 camera')`), true, "a checked alternative is presented as a suggestion");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]')?.textContent.includes('Available when checked · not reserved')`), true, "an alternative is clearly marked as a timed suggestion rather than a reservation");
    assert.deepEqual(await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="gaffer-extension-card"] img')).map(image=>image.getAttribute('src'))`), [photos.camera, photos.lens, photos.alternative], "available, unavailable, and alternative cards use the exact listing images");
    for (let attempt = 0; attempt < 80 && !await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="gaffer-extension-card"] img')).every(image=>image.complete&&image.naturalWidth>0)`); attempt++) await wait(100);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="gaffer-extension-card"] img')).every(image=>image.complete&&image.naturalWidth>0)`), true, "all real listing photos load in the offer card");
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="gaffer-extension-card"] a[href*="stripe"], [data-testid="gaffer-extension-card"] a[href*="checkout"]').length`), 0, "the informational offer has no payment link");
    assert.equal(await client.evaluate(`window.requests`), 0, "rendering a Gaffer offer does not submit a rental request");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-ask-alt-0"]').textContent.trim()`), 'Write swap message', 'The alternative action identifies the draft without implying that a request was sent');
    await client.evaluate(`document.querySelector('[data-testid="extension-offer-ask-alt-0"]').click()`);
    const prefetched = await client.evaluate(`window.prefill`);
    assert.match(prefetched, /Sony FX6 camera/);assert.match(prefetched, /Sony 24–70mm lens/);assert.match(prefetched, /not reserved/i);assert.match(prefetched, /original return deadline/i);
    assert.match(prefetched, /until the change is agreed and completed/i, 'A verbal confirmation alone does not change the deadline');
    assert.doesNotMatch(prefetched,/tags:/i,'The drafted question uses readable names');
    assert.equal(await client.evaluate(`window.requests`), 0, "asking about an alternative only prefills the chat; it does not submit a change");
    fs.writeFileSync("/tmp/dbc-gaffer-extension-offer-desktop.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    let contentSize = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
    fs.writeFileSync("/tmp/dbc-gaffer-extension-offer-desktop-full.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1280, height: Math.ceil(contentSize.height), scale: 1 } })).data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 844, deviceScaleFactor: 1, mobile: true }); await wait(100);
    contentSize = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
    fs.writeFileSync("/tmp/dbc-gaffer-extension-offer-mobile-full.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: 320, height: Math.ceil(contentSize.height), scale: 1 } })).data, "base64"));
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`), true, "the renter extension card does not overflow a phone viewport");
    const embeddedSchedule = await client.evaluate(`(() => {
      const root = document.getElementById('root');
      root.style.width = '212px';
      const card = root.querySelector('[data-testid="extension-offer-available-items"] article');
      const date = Array.from(card.querySelectorAll('p')).find(row => row.textContent.includes('Original return'));
      const width = date.getBoundingClientRect().width;
      const lines = Math.round(date.getBoundingClientRect().height / parseFloat(getComputedStyle(date).lineHeight));
      root.style.removeProperty('width');
      return { width, lines };
    })()`);
    assert(embeddedSchedule.width >= 90 && embeddedSchedule.lines <= 5, `The return dates stay readable inside a narrow chat bubble: ${JSON.stringify(embeddedSchedule)}`);
    const alternativeAskTarget = await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="extension-offer-ask-alt-0"]'),rect=button?.getBoundingClientRect();return rect?{width:rect.width,height:rect.height}:null})()`);
    assert(alternativeAskTarget && alternativeAskTarget.width >= 44 && alternativeAskTarget.height >= 44, `The alternative Ask team control has a comfortable 44px mobile tap target: ${JSON.stringify(alternativeAskTarget)}`);
    const alternativeLayout = await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="extension-offer-ask-alt-0"]'),row=button.parentElement,image=row.querySelector('img').getBoundingClientRect(),copy=row.querySelector('p').getBoundingClientRect(),action=button.getBoundingClientRect();return{fits:row.scrollWidth<=row.clientWidth+1,imageRight:image.right,copyLeft:copy.left,copyRight:copy.right,copyWidth:copy.width,copyBottom:copy.bottom,buttonLeft:action.left,buttonTop:action.top}})()`);
    assert(alternativeLayout.fits&&alternativeLayout.imageRight<=alternativeLayout.copyLeft+1&&alternativeLayout.copyWidth>=100&&(alternativeLayout.copyRight<=alternativeLayout.buttonLeft+1||alternativeLayout.copyBottom<=alternativeLayout.buttonTop+1),`Alternative photo, text and action do not overlap: ${JSON.stringify(alternativeLayout)}`);
    assert(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-open"]').getBoundingClientRect().height >= 44`), "the Gaffer extension entry action is touch sized");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-open"]').textContent`), 'Choose extension dates', 'the chat action explains the next step rather than implying a request was sent');
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="gaffer-extension-card"] svg[viewBox="0 0 100 100"]')).animationName`),'none','extension ornament respects reduced motion');
    await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    assert.match(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').textContent`), /Estimate only · return time may change the price\. Team approval required\./);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').textContent`), /unavailable items keep their original return time/);
    const narrowTitle = await client.evaluate(`(()=>{const title=document.querySelector('[data-testid="extension-offer-available-items"] strong');return title?{text:title.textContent.trim(),textOverflow:getComputedStyle(title).textOverflow,overflow:getComputedStyle(title).overflow,whiteSpace:getComputedStyle(title).whiteSpace,rect:{left:title.getBoundingClientRect().left,right:title.getBoundingClientRect().right,width:title.getBoundingClientRect().width,height:title.getBoundingClientRect().height}}:null})()`);
    assert(narrowTitle?.text.includes("Sony FX3 camera"), `The narrow renter card keeps the whole listing name available: ${JSON.stringify(narrowTitle)}`);
    assert.notEqual(narrowTitle?.textOverflow, "ellipsis", `The 320px listing name wraps instead of disappearing behind an ellipsis: ${JSON.stringify(narrowTitle)}`);
    assert(narrowTitle.rect.left >= 0 && narrowTitle.rect.right <= 320, `The complete listing title stays within the narrow phone card: ${JSON.stringify(narrowTitle)}`);
    fs.writeFileSync("/tmp/dbc-gaffer-extension-offer-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await wait(100);
    fs.writeFileSync("/tmp/dbc-gaffer-extension-offer-mobile.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-open"]').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',modifiers:8,windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',modifiers:8,windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="extension-offer-ask-alt-0"]');return document.activeElement===button&&button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'alternative action has visible keyboard focus');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="gaffer-extension-open"]');return document.activeElement===button&&button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'request action has visible keyboard focus');
    fs.writeFileSync('/tmp/dbc-gaffer-extension-offer-action.png', Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});await wait(50);
    assert.equal(await client.evaluate(`window.requests`), 1, "the card only opens the existing regular request form; it does not submit one");
    assert.deepEqual(await client.evaluate(`window.requestDetails`), { bookingId: "booking-camera", extraDays: 2, lineItemIndexes: [0], expectedItems: [{index:0,listingId:'camera-listing',qty:1,end:Date.UTC(2030,0,4),returnTime:'17:00'}] }, "continuing carries the selected line identity as well as its index");
    await client.evaluate(`window.fixture.bookingItems=[{index:0,title:'Camera',imageSources:[${JSON.stringify(photos.camera)}]},{index:1,title:'Lens',imageSources:[${JSON.stringify(photos.lens)}]}];window.renderOffer({quoteStatus:'unavailable',unavailableItems:[{title:'Lens'},{title:'Unknown item'}],alternatives:[{title:'Unmapped alternative'},{lineIndex:1,title:'Mapped alternative'}]})`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"] [data-offer-status="unavailable"] img')?.getAttribute('src')`), photos.lens, "an unindexed subset uses the matching booked title, not the first booking photo");
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="extension-offer-unavailable-items"] [data-offer-status="unavailable"]')[1].querySelectorAll('img').length`), 0, "an unidentifiable item never inherits a different booked item's photo");
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]').textContent`), /Unmapped alternative|Mapped alternative/, "unindexed items do not inherit alternatives through undefined index equality");
    await client.evaluate(`window.renderOffer({quoteStatus:'unavailable',unavailableItems:[{index:1,title:'Lens'}],alternatives:[{lineIndex:1,title:'Mapped alternative'},{title:'Unmapped alternative'}]})`);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]').textContent`), /Mapped alternative/, "equivalent index fields correctly associate a mapped alternative");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]').textContent`), /Availability not checked · ask us/, "An alternative without stock evidence is not presented as available");
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]').textContent`), /Available when checked/, "The group cannot imply an unchecked alternative was available");
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]').textContent`), /Unmapped alternative/, "unmapped alternatives stay out of the item card");
    await client.evaluate(`window.fixture.bookingItems=[{index:0,title:'Lens',imageSources:[${JSON.stringify(photos.camera)}]},{index:1,title:'Lens',imageSources:[${JSON.stringify(photos.lens)}]}];window.renderOffer({quoteStatus:'unavailable',unavailableItems:[{title:'Lens'}]})`);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="extension-offer-unavailable-items"] img').length`), 0, "duplicate booked titles without a line index never pick an arbitrary photo");
    const largeOffer = {
      version: 1,
      bookingId: "booking-camera",
      quoteStatus: "partial",
      total: 8,
      availableItems: [0, 1].map(index => ({ index, listingId:`listing-${index}`, qty:1, originalEnd:Date.UTC(2030,0,4), originalReturnTime:'17:00', title: `Available kit ${index + 1}`, total: 4, imageSources: [photos.camera] })),
      unavailableItems: Array.from({ length: 8 }, (_, index) => ({ index: index + 2, title: `Unavailable kit ${index + 1}`, originalEnd: Date.UTC(2030, 0, 4), originalReturnTime: "17:00", imageSources: [photos.lens] })),
      items: Array.from({ length: 10 }, (_, index) => ({ index, title: `Rental kit ${index + 1}` })),
    };
    await client.evaluate(`window.renderOffer(${JSON.stringify(largeOffer)})`);
    await client.evaluate(`window.requestDetails=null;document.querySelector('[data-testid="gaffer-extension-open"]').click()`);
    assert.deepEqual(await client.evaluate(`window.requestDetails`), { bookingId: "booking-camera", lineItemIndexes: [0, 1], expectedItems:[{index:0,listingId:'listing-0',qty:1,end:Date.UTC(2030,0,4),returnTime:'17:00'},{index:1,listingId:'listing-1',qty:1,end:Date.UTC(2030,0,4),returnTime:'17:00'}] }, "an offer without availableIndexes carries only its available lines and their identities");
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="extension-offer-unavailable-items"] [data-offer-status="unavailable"]').length`), 6, "a large basket keeps the first six unavailable lines compact");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-expand-items"]')?.textContent.includes('2 more')`), true, "the hidden count reflects the two omitted unavailable lines, not the unrelated items array");
    assert(await client.evaluate(`document.querySelector('[data-testid="extension-offer-expand-items"]').getBoundingClientRect().height >= 44`), "the large-basket expand/collapse action is touch sized");
    await client.evaluate(`document.querySelector('[data-testid="extension-offer-expand-items"]').click()`);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="extension-offer-unavailable-items"] [data-offer-status="unavailable"]').length`), 8, "expanding the kit shows every unavailable line and its original return time");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]')?.textContent.includes('Unavailable kit 8') && document.querySelector('[data-testid="extension-offer-unavailable-items"]')?.textContent.includes('Return as planned · 4 Jan 2030 · 17:00')`), true, "the final unavailable item and its deadline are visible after expansion");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-expand-items"]')?.textContent.includes('Show fewer items')`), true, "the expanded basket can collapse back to its compact view");
    await client.evaluate(`window.renderOffer(window.fixture.offer)`);
    await client.evaluate(`window.renderOffer({quoteStatus:'partial',availableItems:[{title:'Unknown line'}],unavailableItems:[{index:1,title:'Unavailable line'}]})`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-open"]')`), null, "a partial offer with no reliable item index cannot preselect an unrelated rental line");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').textContent`), /fresh extension check/, "a malformed offer tells the renter how to proceed");
    await client.evaluate(`window.renderOffer({quoteStatus:'partial',availableIndexes:[1],availableItems:[{index:0,title:'Camera'}]})`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-open"]')`),null,'Mismatched quoted indexes cannot preselect a different item');
    await client.evaluate(`window.renderOffer({quoteStatus:'duration_required',items:[{title:'Unidentified item'}]})`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-open"]')`),null,'A duration-only offer without a stable item index cannot silently select the first booking line');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').textContent`),/fresh extension check/,'An unidentified duration-only item offers a safe next step');
    await client.evaluate(`window.renderOffer({version:1,bookingId:'booking-camera',quoteStatus:'unavailable',total:99,availableIndexes:[0],items:[{index:0,title:'Sony FX3 camera',lineTotal:99,imageSources:[${JSON.stringify(photos.camera)}]}],unavailableItems:[],approvalRequired:true,paymentLinkAfterApprovalOnly:true,datesChanged:false})`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-open"]')`), null, "an unavailable quote with no extendable items does not invite an impossible extension request");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]')?.textContent.includes('£99.00')`), false, "unavailable quote metadata never exposes stale totals or line prices");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-available-items"]')`), null, "unavailable quote metadata cannot relabel a line as extendable");
    await client.evaluate(`window.renderOffer({version:1,bookingId:'booking-camera',quoteStatus:'duration_required',total:404,availableIndexes:[],items:[{index:0,listingId:'camera-listing',title:'Sony FX3 camera',qty:1,lineTotal:404,originalEnd:${Date.UTC(2030,0,4)},originalReturnTime:'17:00',imageSources:[${JSON.stringify(photos.camera)}],availability:'unchecked'}],unavailableItems:[],approvalRequired:true,paymentLinkAfterApprovalOnly:true,datesChanged:false})`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unchecked-items"]')?.textContent.includes('Choose days')&&document.querySelector('[data-testid="extension-offer-unchecked-items"]')?.textContent.includes('Original return · 4 Jan 2030 · 17:00')`), true, "duration-required offers show original dates without claiming a quote or availability");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]')?.textContent.includes('Proposed total')`), false, "duration-required offers do not show a price");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]')?.textContent.includes('£404.00')`), false, "duration-required offers hide stale total and line-price fields");
    await client.evaluate(`window.requests=0;window.requestDetails=null;document.querySelector('[data-testid="gaffer-extension-open"]').click()`);
    assert.deepEqual(await client.evaluate(`window.requestDetails`), { bookingId: "booking-camera", lineItemIndexes: [0], expectedItems:[{index:0,listingId:'camera-listing',qty:1,end:Date.UTC(2030,0,4),returnTime:'17:00'}] }, "a duration clarification preserves the exact matched booking item without inventing days");
    await client.evaluate(`window.renderOffer({...window.fixture.offer,bookingId:'unrelated-booking'})`);
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').textContent.includes('fresh extension check')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="gaffer-extension-open"]')`), false, "an offer from another rental cannot open this rental's request form");
    console.log("PASS Gaffer extension offer browser: real item and alternative photos, quoted available subset, accurate large-basket expansion with every original return deadline, duration-required state, and request-form-only action. Synthetic data only.");
  } finally {
    if (client) { client.close(); try { await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`); } catch {} }
    if (chrome && chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    server.close(); await wait(100); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
