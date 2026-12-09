const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, "..");
  const fixturePhotos = {
    "/fixture-camera.webp": path.join(root, "public/images/home/ready-to-shoot-kit-20261028.webp"),
    "/fixture-lens.webp": path.join(root, "public/images/home/maintained-cinema-gear-20261028.webp"),
  };
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{RentalDeliveryQuoteApproval}from'./src/components/rentals/RentalDeliveryQuoteApproval';const root=createRoot(document.getElementById('root'));window.mountQuote=(quoteId,token='fixture-renter')=>root.render(<RentalDeliveryQuoteApproval token={token} quoteId={quoteId}/>);window.mountQuote('fixture-quote');`;
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    plugins: [{ name: "delivery-quote-fixture", setup(build) {
      build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/lib\/pricing|@\/lib\/chatLinks|@\/lib\/renterFacingError|@\/components\/SmartImage)$/ }, args => args.path === "@/components/SmartImage" ? ({ path: path.join(root, "src/components/SmartImage.tsx") }) : ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "js", resolveDir: root, contents:
        args.path === "convex/react" ? `import{useSyncExternalStore}from'react';export const useQuery=(_ref,args)=>{window.latestQuoteQuery=args;return useSyncExternalStore(callback=>{window.quoteListener=callback;return()=>{window.quoteListener=null}},()=>{window.quote.serverNow??=Date.now();return window.quote})};export const useAction=ref=>async args=>{window.actions.push({ref:String(ref),args});if(window.failDecline&&String(ref).endsWith('.decline'))throw Error('Failed to fetch');if(window.holdAction)return await new Promise(resolve=>{window.finishAction=resolve});return String(ref).endsWith('.accept')?(location.search.includes('unknown')?null:location.search.includes('review')?{paid:false,review:true}:location.search.includes('processing')?{processing:true}:{paid:true}):{ok:true}};` :
        args.path === "@cvx/_generated/api" ? `const path=a=>new Proxy({}, {get:(_,b)=>a+'.'+String(b)});export const api=new Proxy({}, {get:(_,a)=>path(String(a))});` :
        args.path === "@/lib/pricing" ? `export const formatGbp=value=>'£'+value.toFixed(2);` :
        args.path === "@/lib/chatLinks" ? `export const approvedStripeCheckoutUrl=value=>typeof value==='string'&&value.startsWith('https://checkout.stripe.com/')?value:null;` :
        `export const renterFacingError=(_,fallback)=>fallback;`
      }));
    }}],
  });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(root, "public", request.url))); }
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css"), "utf8") + "\n" + css.css + '\nbody{font-family:Inter,"Inter Fallback",sans-serif!important}'); }
    if (fixturePhotos[request.url]) { response.setHeader("content-type", "image/webp"); return response.end(fs.readFileSync(fixturePhotos[request.url])); }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;padding:8px;background:#141616;color:#eee;font:14px Arial"><div id="root"></div><script>window.actions=[];const params=new URLSearchParams(location.search),checkout=params.has('checkout'),expireSoon=params.has('expire'),deliveryLegs=params.has('roundtrip')?'round_trip':'one_way';window.quote={id:'fixture-quote',status:checkout?'checkout_open':'awaiting_acceptance',expiresAt:Date.now()+60000,checkoutExpiresAt:checkout?Date.now()+(expireSoon?250:60000):undefined,hasPaymentSession:checkout,useAccountCredit:params.has('credit'),deliveryLegs,amountPence:2500,deliveryAddress:'Trafalgar Square, London',discountPence:500,isStudioBenefit:false,termsText:deliveryLegs==='one_way'?'Return outside Waterstones bookstore in Trafalgar Square.':'Courier collection at the agreed return time.',items:[{title:'Sony FX3 camera',qty:1,start:Date.parse('2030-01-02T12:00:00Z'),end:Date.parse('2030-01-04T12:00:00Z'),imageSources:['/fixture-camera.webp']},{title:'Sony 24–70mm lens',qty:2,start:Date.parse('2030-01-03T12:00:00Z'),end:Date.parse('2030-01-05T12:00:00Z'),imageSources:['/fixture-lens.webp']}]}</script><script src="/bundle.js"></script>`);
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-delivery-quote-card-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore" });
  let client;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${profile}/DevToolsActivePort`, "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port, "Headless Chrome exposes its local inspection port");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"rental-delivery-quote-card\\\"]')"); attempt++) await wait(50);
    const visibleListingPhotos = `Array.from(document.querySelectorAll('[data-testid="delivery-quote-listings"] img')).length===2&&Array.from(document.querySelectorAll('[data-testid="delivery-quote-listings"] img')).every(image=>image.complete&&image.naturalWidth>100&&image.naturalHeight>50&&Number(getComputedStyle(image).opacity)>.95)`;
    for (let attempt = 0; attempt < 100 && !await client.evaluate(visibleListingPhotos); attempt++) await wait(50);
    assert.equal(await client.evaluate(visibleListingPhotos), true, "Both listing photos must finish loading and fading in before visual inspection");
    await client.evaluate(`document.fonts.ready`);
    assert.equal(await client.evaluate(`location.pathname`), "/", "the local delivery fixture route is loaded");
    assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="rental-delivery-quote-card"]')).fontFamily`), /Inter/, "the card uses the site sans role");
    assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`), true, "the vendored Inter face is loaded");
    const panelLayout = `(()=>{const quote=document.querySelector('[data-testid="delivery-quote-summary-panel"]'),consent=document.querySelector('[data-testid="delivery-quote-consent-panel"]'),address=consent.querySelector('[data-testid="delivery-quote-courier-address"]'),quoteBox=quote.getBoundingClientRect(),consentBox=consent.getBoundingClientRect();return{gap:consentBox.top-quoteBox.bottom,left:consentBox.left,right:consentBox.right,quoteLeft:quoteBox.left,quoteRight:quoteBox.right,viewport:innerWidth,rows:[...consent.querySelectorAll('dt')].map(row=>row.textContent),address:address?.textContent,scoped:!quote.contains(consent)&&!quote.innerText.includes(address.textContent),acceptInConsent:!!consent.querySelector('[data-testid="delivery-quote-accept"]'),copy:consent.innerText};})()`;
    const assertPanels = panel => {
      assert(panel.gap>=12&&panel.left===panel.quoteLeft&&panel.right===panel.quoteRight&&panel.right<=panel.viewport, `Quote and consent should be separate, aligned surfaces: ${JSON.stringify(panel)}`);
      assert.deepEqual(panel.rows,['Service','Timing','Packing']);
      assert.equal(panel.address,'Trafalgar Square, London');
      assert(panel.scoped&&panel.acceptInConsent,'The address appears once beside the acceptance alongside its own service summary');
      assert.doesNotMatch(panel.copy,/set\s*up|setup/i,'Courier delivery must never imply equipment setup');
    };
    assertPanels(await client.evaluate(panelLayout));
    const mobile = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),measure=selector=>card?.querySelector(selector)?.getBoundingClientRect().height;return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,card:card?.getBoundingClientRect().toJSON(),stage:card?.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,termsHeight:measure('[data-testid="delivery-quote-terms"]'),acceptHeight:measure('[data-testid="delivery-quote-accept"]'),declineHeight:measure('[data-testid="delivery-quote-decline"]'),copy:card?.innerText}})()`);
    let fullSize = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
    fs.writeFileSync("/tmp/dbc-delivery-card-mobile-full.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png",captureBeyondViewport:true,clip:{x:0,y:0,width:320,height:Math.ceil(fullSize.height),scale:1}})).data,"base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await wait(100);
    assertPanels(await client.evaluate(panelLayout));
    fullSize = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
    fs.writeFileSync("/tmp/dbc-delivery-card-desktop-full.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png",captureBeyondViewport:true,clip:{x:0,y:0,width:1280,height:Math.ceil(fullSize.height),scale:1}})).data,"base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    await wait(100);
    assert.equal(mobile.stage, "Review your quote");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]').getAttribute('role')`), "status", "quote state changes are announced to assistive technology");
    await client.evaluate(`window.quote={...window.quote,deliveryAddress:'1 Example Street, London SW1A 1AA'};window.quoteListener()`);
    const postcodeLayout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),postcode=card.querySelector('[data-testid="delivery-quote-postcode"]');return {text:postcode?.textContent,right:postcode?.getBoundingClientRect().right,cardRight:card.getBoundingClientRect().right,scrollWidth:document.documentElement.scrollWidth}})()`);
    assert.equal(postcodeLayout.text, "SW1A 1AA", "the quote summary shows the actual delivery postcode when provided");
    assert(postcodeLayout.right <= postcodeLayout.cardRight && postcodeLayout.scrollWidth <= 320, "the extra postcode fits a narrow phone");
    assert(await client.evaluate(`(()=>{const stage=document.querySelector('[data-testid="delivery-quote-stage"] span:last-child');return stage.scrollWidth<=stage.clientWidth})()`), "the default status remains legible without truncation beside the price");
    await client.evaluate(`window.quote={...window.quote,status:'checkout_open',hasPaymentSession:true,amountPence:123456789};window.quoteListener()`);
    assert(await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),stage=card.querySelector('[data-testid="delivery-quote-stage"] span:last-child'),price=card.querySelector('[data-testid="delivery-quote-price"]');return stage.scrollWidth<=stage.clientWidth&&price.getBoundingClientRect().right<=card.getBoundingClientRect().right&&price.scrollWidth<=price.clientWidth})()`), "a large quote and payment status remain fully visible on a narrow phone");
    fs.writeFileSync("/tmp/dbc-delivery-quote-large-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.evaluate(`window.quote={...window.quote,status:'awaiting_acceptance',hasPaymentSession:false,amountPence:2500};window.quoteListener()`);
    fs.writeFileSync("/tmp/dbc-delivery-quote-postcode-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.evaluate(`window.quote={...window.quote,deliveryAddress:'Trafalgar Square, London'};window.quoteListener()`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-postcode"]')`), false, "an unprovided postcode is never invented");
    assert(mobile.documentWidth <= 320 && mobile.card?.right <= 320, `The quote card fits a 320px phone without horizontal overflow: ${JSON.stringify(mobile)}`);
    assert(mobile.termsHeight >= 44 && mobile.acceptHeight >= 44 && mobile.declineHeight >= 44, `Terms and decisions meet the touch target: ${JSON.stringify(mobile)}`);
    await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"] summary').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});
    assert(await client.evaluate(`(()=>{const control=document.querySelector('[data-testid="rental-delivery-quote-card"] summary');return document.activeElement===control&&getComputedStyle(control).outlineStyle!=='none'})()`),'The quote terms disclosure has visible keyboard focus');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"] details').open`),true,'The real quote terms open by keyboard');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').checked`),false,'Opening quote terms does not accept them');
    await client.evaluate(`window.quote={...window.quote,termsText:'Delivery note: '+('LONGUNBROKENREFERENCE'.repeat(12))};window.quoteListener()`);
    assert(await client.evaluate(`(()=>{const details=document.querySelector('[data-testid="rental-delivery-quote-card"] details'),copy=details.querySelector('p');return details.scrollWidth<=details.clientWidth+1&&copy.scrollWidth<=copy.clientWidth+1})()`),'Long quote references wrap inside the narrow card');
    fs.writeFileSync('/tmp/dbc-delivery-terms-focus-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert(mobile.copy.includes("Your rental changes only after you accept this quote and any required payment succeeds.") && mobile.copy.includes("Trafalgar Square"));
    assert.match(mobile.copy, /2\s*–\s*4 Jan 2030/);
    assert.match(mobile.copy, /3\s*–\s*5 Jan 2030/, "each listing shows its own dates, rather than implying a single delivery window");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-shared-dates"]')`), false, 'Different item dates never become a shared date');
    await client.evaluate(`window.savedQuoteItems=window.quote.items;window.quote={...window.quote,items:window.quote.items.map(item=>({...item,start:window.quote.items[0].start,end:window.quote.items[0].end}))};window.quoteListener()`);await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-shared-dates"]').innerText`), /Rental dates[\s\S]*2\s*–\s*4 Jan 2030/i);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-shared-dates"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);
    fs.writeFileSync('/tmp/dbc-delivery-shared-dates-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-listings"]').innerText`), /Rental dates/, 'Shared dates are not duplicated on each item');
    await client.evaluate(`window.quote={...window.quote,items:window.savedQuoteItems};window.quoteListener()`);await wait(50);
    await client.evaluate(`window.quote={...window.quote,items:window.quote.items.map((item,index)=>({...item,pickupTime:index?'11:30':'09:00',returnTime:index?'19:00':'18:00'}))};window.quoteListener()`);
    const bookedTimes = await client.evaluate(`document.querySelector('[data-testid="delivery-quote-listings"]').innerText`);
    assert.match(bookedTimes, /Start 09:00 · Return 18:00 London time/);
    assert.match(bookedTimes, /Start 11:30 · Return 19:00 London time/);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').innerText`), /Courier timing will be confirmed by the team/);
    const inlineTerms = await client.evaluate(`(()=>{const label=document.querySelector('[data-testid="delivery-quote-terms"]');const link=label.querySelector('a');return {href:link?.getAttribute('href'),target:link?.target,rel:link?.rel,checked:label.querySelector('input').checked}})()`);
    assert.match(inlineTerms.href, /^\/legal\/delivery-disclaimer\?version=/);
    assert.equal(inlineTerms.target, "_blank");
    assert.equal(inlineTerms.rel, "noopener noreferrer");
    assert.equal(inlineTerms.checked, false, "linking terms must not pre-accept them");
    await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="delivery-quote-terms"] a');link.addEventListener('click',event=>event.preventDefault(),{once:true});link.click()})()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').checked`), false, "Opening delivery terms does not consent on the renter's behalf");
    const listingPhotos = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),rail=card?.querySelector('[data-testid="delivery-quote-listings"]'),images=[...(rail?.querySelectorAll('img')??[])];return{count:images.length,titles:[...(rail?.querySelectorAll('article')??[])].map(item=>item.innerText),sources:images.map(image=>image.getAttribute('src')),dimensions:images.map(image=>[image.naturalWidth,image.naturalHeight]),loaded:images.map(image=>image.complete&&image.naturalWidth>100&&image.naturalHeight>50),outside:[...document.querySelectorAll('img')].filter(image=>!card?.contains(image)).length,copy:card?.innerText}})()`);
    assert.equal(listingPhotos.count, 2, `The delivery quote card shows the actual booked listings: ${JSON.stringify(listingPhotos)}`);
    assert.match(listingPhotos.titles[0], /Sony FX3 camera[\s\S]*×1 item/);
    assert.match(listingPhotos.titles[1], /Sony 24–70mm lens[\s\S]*×2 items/);
    await client.evaluate(`window.quote={...window.quote,items:window.quote.items.map((item,index)=>index===0?{...item,qty:null}:item)};window.quoteListener()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelector('[data-testid="delivery-quote-listings"] article')?.innerText.includes('Quantity unavailable')`);attempt++)await wait(25);
    const unknownQuantity = await client.evaluate(`document.querySelector('[data-testid="delivery-quote-listings"] article')?.innerText`);
    assert.match(unknownQuantity, /Quantity unavailable/, 'An absent quantity is presented honestly');
    assert.doesNotMatch(unknownQuantity, /×1 item|×null/, 'The card never invents an item count');
    await client.evaluate(`window.quote={...window.quote,items:window.quote.items.map((item,index)=>index===0?{...item,qty:1}:item)};window.quoteListener()`);
    assert.deepEqual(listingPhotos.sources, ["/fixture-camera.webp", "/fixture-lens.webp"]);
    assert(listingPhotos.loaded.every(Boolean), `Photographic WebP fixtures decode at full image dimensions inside the chat card: ${JSON.stringify(listingPhotos)}`);
    const listingLayout = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="delivery-quote-listings"] article')].map(item=>{const bounds=item.getBoundingClientRect(),image=item.querySelector('img').getBoundingClientRect(),copy=item.querySelector('p').getBoundingClientRect();return{fits:item.scrollWidth<=item.clientWidth+1,imageLeft:image.left,copyLeft:copy.left,imageRight:image.right,copyRight:copy.right,itemLeft:bounds.left,itemRight:bounds.right}}))()`);
    assert(listingLayout.every(item=>item.fits&&item.imageLeft>=item.itemLeft-1&&item.imageRight<=item.copyLeft+1&&item.copyRight<=item.itemRight+1),`Listing photos and text do not overlap or overflow at phone width: ${JSON.stringify(listingLayout)}`);
    assert.match(listingPhotos.copy, /£25\.00/);
    assert.match(listingPhotos.copy, /Member saving: £5\.00/);
    assert.equal(listingPhotos.outside, 0, "listing photos stay inside the chat card and are not attached to its header");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').disabled`), true, "Delivery requires terms acceptance");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').textContent.trim()`), 'Decline this delivery quote', 'Declining only rejects this delivery quote');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').textContent.trim()`), 'Accept & continue to payment', 'The action says it opens a payment step rather than charging immediately');
    await client.evaluate(`window.quote={...window.quote,availableAccountCreditPence:2500};window.quoteListener()`);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-account-credit"] input').click()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').textContent.trim()`), 'Accept & use account credit');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').innerText`), /credit is checked again.*may need to pay the rest/i, 'A credit estimate cannot promise a fully funded quote if the balance changes');
    assert.equal(await client.evaluate('window.actions.length'), 0, 'Selecting credit or viewing the quote does not submit an action');
    await client.evaluate(`window.quote={...window.quote,availableAccountCreditPence:0};window.quoteListener()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-account-credit"] input')?.checked`), true, 'The selected credit option remains accessible when the balance drops to zero');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').innerText`), /Untick this option to pay by card/);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-account-credit"] input').click()`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-account-credit"]')`), false, 'The renter can remove the unavailable credit selection');
    const termsLink = await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="delivery-terms-link"]');return {href:link?.getAttribute('href'),target:link?.target,rel:link?.rel,visible:link?.getBoundingClientRect().height>0}})()`);
    assert.deepEqual(termsLink, {href:"/legal/delivery-disclaimer?version=2026-10-delivery-v2",target:"_blank",rel:"noopener noreferrer",visible:true}, "The highlighted link opens the versioned delivery terms without leaving the quote");
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="rental-delivery-quote-card"] svg[viewBox="0 0 100 100"]')).animationName`),'none','decorative aperture respects reduced motion');
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="chat-aperture-orbit"]')).animationName`),'none','the glowing orbit also respects reduced motion');
    await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="delivery-quote-listings"] img')).every(image=>image.classList.contains('loaded')&&Number(getComputedStyle(image).opacity)>.99)`); attempt++) await wait(50);
    assert(await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="delivery-quote-listings"] img')).every(image=>image.classList.contains('loaded')&&Number(getComputedStyle(image).opacity)>.99)`), 'Both listing photographs become visibly rendered, not just downloaded');
    fs.writeFileSync("/tmp/dbc-delivery-quote-card-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').scrollIntoView({block:'start',behavior:'instant'})`);await wait(100);
    fs.writeFileSync('/tmp/dbc-delivery-aperture-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    const mobile390 = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),rail=card?.querySelector('[data-testid="delivery-quote-listings"]'),images=[...(rail?.querySelectorAll('img')??[])];return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,card:card?.getBoundingClientRect().toJSON(),photos:images.map(image=>({src:image.getAttribute('src'),loaded:image.complete&&image.naturalWidth>100&&image.naturalHeight>50})),copy:card?.innerText}})()`);
    assert(mobile390.documentWidth <= 390 && mobile390.card?.right <= 390, `The delivery card fits at 390px: ${JSON.stringify(mobile390)}`);
    assert.equal(mobile390.photos.length, 2);
    assert(mobile390.photos.every(photo => photo.loaded));
    assert.match(mobile390.copy, /£25\.00/);
    assert.match(mobile390.copy, /Member saving: £5\.00/);
    fs.writeFileSync("/tmp/dbc-delivery-quote-card-390.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"]').scrollIntoView({block:'center',behavior:'instant'})`);
    fs.writeFileSync("/tmp/dbc-delivery-quote-consent-390.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?roundtrip=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"rental-delivery-quote-card\\\"]')"); attempt++) await wait(50);
    const roundTripCopy = await client.evaluate(`(()=>({copy:document.querySelector('[data-testid="rental-delivery-quote-card"]')?.innerText,returnPoint:!!document.querySelector('[data-testid="delivery-quote-return-point"]')}))()`);
    assert.match(roundTripCopy.copy, /Delivery and collection/);
    assert.equal(roundTripCopy.returnPoint, false, "a courier return leg does not show the in-person Waterstones return point");
    assert.doesNotMatch(roundTripCopy.copy, /Waterstones|Return point:/, "round-trip copy is specific to courier collection");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"rental-delivery-quote-card\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`window.quote={...window.quote,stale:true};window.quoteListener()`);await wait(50);
    const staleCopy = await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').innerText`);
    assert.match(staleCopy, /Your rental changed/);
    assert.doesNotMatch(staleCopy, /Collection stays in place|rental changes only after/i, 'An outdated quote must not describe the current fulfilment');
    await client.evaluate(`window.quote={...window.quote,stale:false};window.quoteListener()`);await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').click()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').disabled`), false);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`document.activeElement===document.querySelector('[data-testid="delivery-quote-terms"] a')`), 'keyboard users can open the linked terms before accepting');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="delivery-quote-accept"]');return document.activeElement===button&&button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'keyboard users can see focus on acceptance');
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    await wait(50);
    assert.deepEqual(await client.evaluate("window.actions[0]"), { ref: "rentalDelivery.accept", args: { token: "fixture-renter", id: "fixture-quote", accepted: true, useAccountCredit: false } });
    assert.match(await client.evaluate("document.body.innerText"), /delivery is confirmed/i);

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-decline\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`window.failDecline=true;document.querySelector('[data-testid="delivery-quote-decline"]').click()`);await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]')?.textContent??''`),/couldn't confirm whether the quote was declined.*check its status before trying again/i,'A lost decline response does not imply it failed');
    await client.evaluate(`window.failDecline=false`);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').click()`);
    await wait(50);
    const declined = await client.evaluate(`({copy:document.body.innerText,accept:!!document.querySelector('[data-testid="delivery-quote-accept"]'),decline:!!document.querySelector('[data-testid="delivery-quote-decline"]')})`);
    assert.match(declined.copy, /Quote declined/);
    assert.match(declined.copy, /this quote made no changes to your rental/i);
    assert.doesNotMatch(declined.copy, /rental stays collection-only/i, 'An old declined quote does not claim the current fulfilment');
    assert.equal(declined.accept || declined.decline, false, "A declined quote cannot be acted on while the subscription catches up");

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?review=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\"delivery-quote-accept\"]')"); attempt++) await wait(50);
    for (const [state, expected] of [["creating_checkout", /credit reserved/i], ["checkout_open", /credit reserved/i], ["paid", /credit used/i], ["failed", /check your account credit balance/i], ["expired", /check your account credit balance/i], ["declined", /check your account credit balance/i]]) {
      await client.evaluate(`window.quote={...window.quote,status:${JSON.stringify(state)},creditAppliedPence:1000,cardDuePence:1500};window.quoteListener()`);
      const creditText=await client.evaluate(`document.querySelector('[data-testid="delivery-credit-status"]')?.textContent`);
      assert.match(creditText,expected,`${state} must accurately describe the credit lifecycle`);
      if(state!=="paid")assert.doesNotMatch(creditText,/credit used/i,`${state} is not proof that credit was consumed`);
    }
    await client.evaluate(`window.quote={...window.quote,status:'awaiting_acceptance',creditAppliedPence:0,cardDuePence:2500};window.quoteListener()`);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    await wait(50);
    const review = await client.evaluate(`({stage:document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,copy:document.querySelector('[data-testid="delivery-payment-review"]')?.innerText,accept:!!document.querySelector('[data-testid="delivery-quote-accept"]')})`);
    assert.equal(review.stage, "Payment under review");
    assert.match(review.copy, /not confirmed yet/i);
    assert.equal(review.accept, false, "an ambiguous payment cannot be resubmitted");
    await client.evaluate(`window.quote={...window.quote,status:'creating_checkout',expiresAt:Date.now()-1000};window.quoteListener();document.dispatchEvent(new Event('visibilitychange'))`);await wait(50);
    const expiredReview = await client.evaluate(`({stage:document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,copy:document.body.innerText,accept:!!document.querySelector('[data-testid="delivery-quote-accept"]'),payment:!!document.querySelector('[data-testid="delivery-quote-payment-link"]')})`);
    assert.equal(expiredReview.stage, 'Payment under review');
    assert.match(expiredReview.copy, /payment needs checking/i);
    assert.doesNotMatch(expiredReview.copy, /fresh quote|no longer current|payment link is being prepared/i, 'A locally elapsed deadline does not suggest another payment or a link while the outcome is uncertain');
    assert.equal(expiredReview.accept || expiredReview.payment, false);
    await client.evaluate(`window.quote={...window.quote,status:'checkout_open',paymentReviewRequired:true,hasPaymentSession:true};window.mountQuote('fixture-quote','fresh-session');window.quoteListener?.()`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`),'Payment under review','The server review marker survives a component remount');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-payment-link"]')`),false,'A payment session is not actionable while the server says review');
    for (const width of [320,390]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});
      await client.evaluate(`document.querySelector('[data-testid="delivery-payment-review"]').scrollIntoView({block:'center',behavior:'instant'})`);
      assert(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`), `Review state fits at ${width}px`);
      fs.writeFileSync(`/tmp/dbc-delivery-payment-review-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await client.evaluate(`window.quote={...window.quote,status:'failed'};window.quoteListener()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`), "Payment failed", "A definitive provider failure replaces payment review");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-payment-review"]')`), false);
    await client.evaluate(`window.quote={...window.quote,status:'paid'};window.quoteListener()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`), "Confirmed");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-payment-review"]')`), false);

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?processing=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-accept\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    await wait(50);
    const processing = await client.evaluate(`({status:document.querySelector('[data-testid="delivery-payment-processing"]')?.innerText,accept:!!document.querySelector('[data-testid="delivery-quote-accept"]'),decline:!!document.querySelector('[data-testid="delivery-quote-decline"]')})`);
    assert.match(processing.status, /unconfirmed until payment succeeds/i);
    assert.equal(processing.accept || processing.decline, false, "Payment processing cannot be resubmitted or declined while awaiting the provider");
    await client.evaluate(`window.quote={...window.quote,status:'paid'};window.quoteListener()`);
    const settled = await client.evaluate(`({stage:document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,processing:!!document.querySelector('[data-testid="delivery-payment-processing"]'),copy:document.body.innerText})`);
    assert.equal(settled.stage, "Confirmed");
    assert.equal(settled.processing, false, "A paid update replaces the transient processing message");
    assert.match(settled.copy, /Delivery is confirmed/);

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?processing=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-accept\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    await wait(50);
    await client.evaluate(`window.quote={...window.quote,status:'failed'};window.quoteListener()`);
    const failed = await client.evaluate(`({stage:document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,processing:!!document.querySelector('[data-testid="delivery-payment-processing"]'),copy:document.body.innerText})`);
    assert.equal(failed.stage, "Payment failed");
    assert.equal(failed.processing, false, "A failed update replaces the transient processing message");
    assert.match(failed.copy, /Ask the rental team for a fresh quote/);
    assert.match(failed.copy, /Payment failed, so this delivery was not confirmed/);

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?unknown=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-accept\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-accept"]').click()`); await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-payment-review"]').innerText`), /payment needs checking.*delivery is not confirmed/i, 'Unknown responses require review, not a repeated acceptance');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-accept"]')`), false);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-decline"]')`), false);
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?checkout=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("location.search==='?checkout=1' && document.readyState==='complete' && !!document.querySelector('[data-testid=\\\"delivery-quote-payment-link\\\"]')"); attempt++) await wait(50);
    assert.equal(await client.evaluate("location.search"), "?checkout=1", "Inspect the new desktop document, not the previous mobile state during navigation");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('link[rel="stylesheet"]')?.sheet`); attempt++) await wait(50);
    assert(await client.evaluate(`!!document.querySelector('link[rel="stylesheet"]')?.sheet`), "The fixture stylesheet must load before checking the touch target");
    const desktop = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),link=card?.querySelector('[data-testid="delivery-quote-payment-link"]');return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,stage:card?.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,linkHeight:link?.getBoundingClientRect().height,tag:link?.tagName}})()`);
    assert.equal(desktop.stage, "Payment due");
    assert(desktop.documentWidth <= 1280 && desktop.linkHeight >= 44 && desktop.tag === "BUTTON", `Payment check remains clear and touch sized: ${JSON.stringify(desktop)}`);
    await client.evaluate(`window.quote={...window.quote,expiresAt:Date.now()-1000};window.quoteListener();document.dispatchEvent(new Event('visibilitychange'))`);
    await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`), "Payment due", "the accepted offer deadline must not hide a still-valid Stripe checkout");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-payment-link"]')`), true);
    await client.evaluate(`window.quote={...window.quote,deliveryAddress:'1 Example Street, London SW1A 1AA'};window.quoteListener()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-postcode"]')?.textContent`), "SW1A 1AA");
    fs.writeFileSync("/tmp/dbc-delivery-quote-postcode-desktop.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.evaluate(`window.quote={...window.quote,stale:true};window.quoteListener()`);
    await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`), "Rental changed");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-payment-link"]')`), false, "a reactive stale quote removes the open payment button");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').innerText`), /check this delivery quote before paying/);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').innerText`), /This quote is no longer current/, "A changed rental has one clear instruction rather than duplicate warnings");
    fs.writeFileSync("/tmp/dbc-delivery-quote-card-desktop.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    for (const [width, credit] of [[320, true], [1280, false]]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 320 });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?checkout=1${credit ? "&credit=1" : ""}` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-payment-link"]')`); attempt++) await wait(50);
      const resumed = await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="delivery-quote-payment-link"]');return {tag:button?.tagName,href:button?.getAttribute('href'),terms:!!document.querySelector('[data-testid="delivery-quote-terms"] input'),width:document.documentElement.scrollWidth,height:button?.getBoundingClientRect().height}})()`);
      assert.equal(resumed.tag, "BUTTON", "Resume uses a real action button, not a direct Stripe link");
      assert.equal(resumed.href, null); assert.equal(resumed.terms, false, "An existing payment session does not require accepting terms again");
      assert(resumed.width <= width && resumed.height >= 44, `Resume action fits at ${width}px: ${JSON.stringify(resumed)}`);
      fs.writeFileSync(`/tmp/dbc-delivery-resume-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      await client.evaluate(`window.holdAction=true;document.querySelector('[data-testid="delivery-quote-payment-link"]').click()`); await wait(50);
      assert.deepEqual(await client.evaluate('window.actions'), [{ ref: "rentalDelivery.accept", args: { token: "fixture-renter", id: "fixture-quote", accepted: true, useAccountCredit: credit } }], "Resume rechecks payment with the previously stored credit choice after reload");
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-payment-link"]').disabled`), true, "Resume cannot be submitted twice while in flight");
    }
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?checkout=1&expire=1` });
    for (let attempt = 0; attempt < 100 && await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent !== 'Quote expired'`); attempt++) await wait(50);
    const expiredCheckout = await client.evaluate(`(()=>({stage:document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,paymentLink:!!document.querySelector('[data-testid="delivery-quote-payment-link"]'),copy:document.body.innerText}))()`);
    assert.equal(expiredCheckout.stage, "Quote expired", `The card updates at Stripe's checkout deadline: ${JSON.stringify(expiredCheckout)}`);
    assert.equal(expiredCheckout.paymentLink, false, "an expired Stripe link is no longer actionable even if quote reconciliation has not run yet");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?checkout=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-payment-link\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`Date.now=()=>window.quote.checkoutExpiresAt+1000;document.dispatchEvent(new Event('visibilitychange'))`);
    await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`), "Quote expired", "resuming a suspended tab refreshes its quote deadline");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-payment-link"]')`), false, "resuming after expiry hides the payment action");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-accept\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`Date.now=()=>window.quote.expiresAt+1000;document.dispatchEvent(new Event('visibilitychange'))`);
    await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`), "Quote expired");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-accept"]')`), false, "resuming after the offer expires hides its acceptance action");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-accept\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`window.quote={...window.quote,availableAccountCreditPence:1000};window.quoteListener()`);await wait(50);
    await client.evaluate(`window.holdAction=true;document.querySelector('[data-testid="delivery-quote-terms"] input').click();const button=document.querySelector('[data-testid="delivery-quote-accept"]');button.click();button.click()`);await wait(50);
    assert.equal(await client.evaluate('window.actions.length'),1,'Rapid acceptance only sends one action');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').disabled`),true,'The submitted terms choice cannot change while acceptance is in flight');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-account-credit"] input').disabled`),true,'The submitted credit choice cannot change while acceptance is in flight');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').textContent.trim()`),'Preparing payment…','Only the selected action shows payment preparation');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').textContent.trim()`),'Decline this delivery quote','The other action does not falsely say it is saving');
    await client.evaluate(`window.quote={...window.quote,id:'another-quote'};window.mountQuote('another-quote')`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`window.latestQuoteQuery?.id==='another-quote'&&!!document.querySelector('[data-testid="delivery-quote-terms"] input')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').checked`),false,'Consent cannot carry over to another delivery quote');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').disabled`),true,'The new quote requires its own acceptance');
    await client.evaluate(`window.finishAction({paid:true})`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]').textContent`),'Review your quote','A late response for the previous quote cannot confirm the new one');
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').click()`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').textContent.trim()`),'Declining quote…','The pending action identifies the quote, not the existing delivery');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').textContent.trim()`),/^Accept/,'The unselected acceptance action does not claim to be processing');
    await client.evaluate(`window.finishAction({ok:true});window.mountQuote('third-quote')`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`window.latestQuoteQuery?.id==='third-quote'&&!!document.querySelector('[data-testid="delivery-quote-terms"] input')`); attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').click();window.mountQuote('another-quote','another-token')`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`window.latestQuoteQuery?.id==='another-quote'&&window.latestQuoteQuery?.token==='another-token'&&!!document.querySelector('[data-testid="delivery-quote-terms"] input')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').checked`),false,'Consent also resets when the signed-in account changes');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`window.quote?.id==='fixture-quote' && window.latestQuoteQuery?.id==='fixture-quote' && !!document.querySelector('[data-testid="delivery-quote-accept"]')`); attempt++) await wait(50);
    await client.evaluate(`window.quote={...window.quote,id:'fast-clock-quote',serverNow:Date.now()};const original=Date.now;Date.now=()=>original()+86400000;window.mountQuote('fast-clock-quote')`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-accept"]')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-accept"]')`),true,'A fast phone clock must not hide a valid server-current quote');
    await client.evaluate(`window.quote={id:'history-quote',historical:true,status:'paid',serverNow:Date.now()};window.mountQuote('history-quote')`);await wait(100);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-historical"]').textContent`),/Past delivery update.*accepted and settled/i,'Historical delivery is described as past, not a current arrangement');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-historical"]').querySelectorAll('a,button').length`),0,'Historical evidence cannot expose an action or payment link');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-historical"]').textContent`),/Example Street|Waterstones|delivery is confirmed/i,'Historical evidence does not expose addresses or assert current delivery');
    console.log("PASS renter delivery quote card: 320px fit, short stage status, 44px controls, required terms acceptance, successful action, verified Stripe button, desktop fit and checkout-link expiry; synthetic quote only.");
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    server.close();
    await wait(100);
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
