const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const postcss = require("postcss");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, "..");
  const fixturePhotos = {
    "/fixture-camera.jpg": path.join(root, "scripts/fixtures/listing-photos/sony-fx3-16-35mm-kit.jpg"),
    "/fixture-lens.jpg": path.join(root, "scripts/fixtures/listing-photos/sony-24-70mm-lens.jpg"),
  };
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{RentalDeliveryQuoteApproval}from'./src/components/rentals/RentalDeliveryQuoteApproval';const root=createRoot(document.getElementById('root'));window.mountQuote=(quoteId,token='fixture-renter')=>root.render(<RentalDeliveryQuoteApproval token={token} quoteId={quoteId} onReply={()=>window.teamMessages=(window.teamMessages||0)+1}/>);window.mountQuote('fixture-quote');`;
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, outdir: "/tmp/dbc-delivery-browser-bundle", loader: { ".css": "local-css" }, platform: "browser", format: "iife", jsx: "automatic",
    plugins: [{ name: "delivery-quote-fixture", setup(build) {
      build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/lib\/pricing|@\/lib\/chatLinks|@\/lib\/renterFacingError|@\/components\/SmartImage)$/ }, args => args.path === "@/components/SmartImage" ? ({ path: path.join(root, "src/components/SmartImage.tsx") }) : ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "js", resolveDir: root, contents:
        args.path === "convex/react" ? `import{useSyncExternalStore}from'react';export const useQuery=(_ref,args)=>{window.latestQuoteQuery=args;return useSyncExternalStore(callback=>{window.quoteListener=callback;return()=>{window.quoteListener=null}},()=>{if(window.reportedQuoteError)return window.reportedQuoteError;if(window.quotePending)return undefined;window.quote.serverNow??=Date.now();return window.quote})};export const useQueries=queries=>{const current=queries.current;return {current:useQuery(current?.query,current?.args)}};export const useAction=ref=>async args=>{window.actions.push({ref:String(ref),args});if(window.failDecline&&String(ref).endsWith('.decline'))throw Error(window.failDecline);if(window.failAccept&&String(ref).endsWith('.accept')){const message=window.failAccept;window.failAccept=null;throw Error(message);}if(window.holdAction)return await new Promise(resolve=>{window.finishAction=resolve});return String(ref).endsWith('.accept')?(location.search.includes('unknown')?null:location.search.includes('review')?{paid:false,review:true}:location.search.includes('processing')?{processing:true}:{paid:true}):{ok:true}};` :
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
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles.find(file => file.path.endsWith(".js")).text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css"), "utf8") + "\n" + css.css + "\n" + bundle.outputFiles.find(file => file.path.endsWith(".css")).text + '\nbody{font-family:Inter,"Inter Fallback",sans-serif!important}'); }
    if (fixturePhotos[request.url]) { response.setHeader("content-type", "image/jpeg"); return response.end(fs.readFileSync(fixturePhotos[request.url])); }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;padding:8px;background:#141616;color:#eee;font:14px Arial"><div id="root"></div><script>window.actions=[];const params=new URLSearchParams(location.search),checkout=params.has('checkout'),expireSoon=params.has('expire'),deliveryLegs=params.has('collection')?'collection_only':params.has('roundtrip')?'round_trip':'one_way';window.quote={id:'fixture-quote',status:checkout?'checkout_open':'awaiting_acceptance',expiresAt:Date.now()+60000,checkoutExpiresAt:checkout?Date.now()+(expireSoon?250:60000):undefined,hasPaymentSession:checkout,useAccountCredit:params.has('credit'),deliveryLegs,amountPence:2500,deliveryAddress:'Trafalgar Square, London',discountPence:500,isStudioBenefit:false,termsText:deliveryLegs==='one_way'?'Return outside Waterstones bookstore in Trafalgar Square.':deliveryLegs==='collection_only'?'Courier collection from your existing delivery address at the agreed return time.':'Courier collection at the agreed return time.',items:[{title:'Sony FX3 camera',qty:1,start:Date.parse('2030-01-02T12:00:00Z'),end:Date.parse('2030-01-04T12:00:00Z'),imageSources:['/fixture-camera.jpg']},{title:'Sony 24–70mm lens',qty:2,start:Date.parse('2030-01-03T12:00:00Z'),end:Date.parse('2030-01-05T12:00:00Z'),imageSources:['/fixture-lens.jpg']}]}</script><script src="/bundle.js"></script>`);
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-delivery-quote-card-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let client;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port, "Headless Chrome exposes its local inspection port");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    if (process.env.DBC_DELIVERY_EMBEDDED_CONSENT_ONLY === "1") {
      for (const [width,height,bubble] of [[320,420,212],[390,460,260],[768,540,435],[1280,720,680]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-accept"]')`);i++)await wait(30);
        const layout=await client.evaluate(`(()=>{
          document.getElementById('root').style.width='${bubble}px';
          const pane=document.querySelector('[data-testid="delivery-quote-consent-panel"]'),link=document.querySelector('[data-testid="delivery-terms-link"]'),accept=pane.querySelector('[data-testid="delivery-quote-accept"]');
          pane.querySelector('dl').scrollIntoView({block:'center',behavior:'instant'});
          const box=pane.getBoundingClientRect();
          const rows=[...pane.querySelectorAll('dd')].map(dd=>{
            const rect=dd.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(dd);
            const fragments=[...range.getClientRects()];
            return {width:rect.width,lines:new Set(fragments.map(fragment=>Math.round(fragment.top))).size,fits:fragments.every(part=>part.left>=box.left&&part.right<=box.right+1)};
          });
          return {rows,inside:pane.scrollWidth<=pane.clientWidth+1,terms:link.getAttribute('href'),termsHeight:link.getBoundingClientRect().height,acceptHeight:accept.getBoundingClientRect().height,disabled:accept.disabled};
        })()`);
        fs.writeFileSync(`/tmp/dbc-chat-delivery-consent-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(layout.inside&&layout.rows.length===3&&layout.rows.every(row=>row.fits&&row.width>=100&&row.lines<=4)&&layout.termsHeight>=44&&layout.acceptHeight>=44&&layout.disabled,`Consent stays readable and operable in a ${bubble}px chat card: ${JSON.stringify(layout)}`);
        assert.match(layout.terms,/^\/legal\/delivery-disclaimer\?version=/);
      }
      const consent=`document.querySelector('[data-testid="delivery-quote-terms"] input')`;
      await client.evaluate(`${consent}.closest('label').click()`);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').disabled`),false,"Acceptance needs the renter's explicit consent");
      console.log("PASS embedded delivery terms and consent fit four chat widths.");
      return;
    }
    if (process.env.DBC_DELIVERY_COLLECTION_CONSENT_ONLY === "1") {
      for (const width of [320, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?collection=1&processing=1` });
        const accept = `document.querySelector('[data-testid="delivery-quote-accept"]')`;
        const terms = `document.querySelector('[data-testid="delivery-quote-terms"] input')`;
        for(let i=0;i<80&&!await client.evaluate(`Boolean(${accept})`);i++)await wait(30);
        assert.equal(await client.evaluate(`${accept}.disabled`), true);
        const link = await client.evaluate(`document.querySelector('[data-testid="delivery-terms-link"]').getAttribute('href')`);
        assert.equal(link, "/legal/delivery-disclaimer?version=2026-10-delivery-v2");
        assert.match(await client.evaluate(`${terms}.closest('label').innerText`), /collection address/i);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').innerText`), /Decline this collection quote/i);
        await client.evaluate(`${terms}.click(); ${accept}.scrollIntoView({block:'end'})`);
        assert.equal(await client.evaluate("window.actions.length"), 0);
        fs.writeFileSync(`/tmp/dbc-collection-terms-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`${accept}.click()`);
        const paymentState = `document.querySelector('[data-testid="delivery-payment-processing"]')`;
        for(let i=0;i<80&&!await client.evaluate(`Boolean(${paymentState})`);i++)await wait(30);
        assert.deepEqual(await client.evaluate("window.actions"), [{ref:"rentalDelivery.accept",args:{token:"fixture-renter",id:"fixture-quote",accepted:true,useAccountCredit:false}}]);
        assert.match(await client.evaluate(`${paymentState}.innerText`), /Collection remains unconfirmed until payment succeeds/);
        await client.evaluate(`window.quote={...window.quote,status:'paid'};window.quoteListener()`);
        for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('Collection is confirmed.')`);i++)await wait(30);
        assert.match(await client.evaluate("document.body.innerText"), /Collection is confirmed\./);
        assert.equal(await client.evaluate(`Boolean(${accept})`), false);
      }
      console.log("PASS collection-only acceptance uses the exact linked terms and waits for confirmed payment at 320px and 1280px.");
      return;
    }
    if (process.env.DBC_DELIVERY_SILENT_READ_ONLY === "1" || !(
      process.env.DBC_DELIVERY_DECISION_FOCUS_ONLY === "1" ||
      process.env.DBC_DELIVERY_READ_RETRY_FOCUS_ONLY === "1" ||
      process.env.DBC_DELIVERY_ACCEPT_READ_RACE_ONLY === "1"
    )) {
      const {identifier} = await client.cmd("Page.addScriptToEvaluateOnNewDocument", { source: `
        const schedule=window.setTimeout;
        window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?150:delay,...args);
        window.quotePending=true;
      ` });
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 820, deviceScaleFactor: 1, mobile: width<600 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?read-timeout=${width}` });
        const retry = `document.querySelector('[data-testid="delivery-quote-read-retry"]')`;
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!${retry}`);attempt++)await wait(30);
        assert(await client.evaluate(`!!${retry}`),'The first silent quote read offers a retry');
        await client.evaluate(`${retry}.focus();${retry}.click()`);
        assert.equal(await client.evaluate(`${retry}.getAttribute('aria-disabled')`),'true');
        for(let attempt=0;attempt<80&&await client.evaluate(`${retry}?.getAttribute('aria-disabled')==='true'`);attempt++)await wait(30);
        assert.equal(await client.evaluate(`${retry}.getAttribute('aria-disabled')`),'false','A second silent read enables retry again');
        assert.equal(await client.evaluate(`document.activeElement===${retry}`),true,'The retry retains keyboard focus');
        await client.evaluate(`${retry}.click();window.quotePending=false;window.quoteListener()`);
        const terms = `document.querySelector('[data-testid="delivery-quote-terms"] input')`;
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!${terms}`);attempt++)await wait(30);
        assert.equal(await client.evaluate(`window.latestQuoteQuery.readAttempt`),2,'The recovered query uses its latest scoped attempt');
        assert.equal(await client.evaluate('document.activeElement?.tagName'),'H3');
        assert(!await client.evaluate(`${terms}.checked`),'A read retry cannot accept delivery terms');
        await client.evaluate(`${terms}.click()`);
        await client.evaluate(`(() => {
          const now=Date.now();Date.now=()=>now+120000;
          document.querySelector('[data-testid="delivery-quote-accept"]').click();
          document.querySelector('[data-testid="delivery-quote-decline"]').click();
        })()`);
        assert.equal(await client.evaluate('window.actions.length'),0,'A stale control cannot submit either decision after the deadline');
        for(let attempt=0;attempt<80&&!await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent==='Quote expired'`);attempt++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`),'Quote expired');
        assert(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`),'The expired quote fits the viewport');
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?late-accept=${width}` });
        for(let attempt=0;attempt<80&&!await client.evaluate(`typeof window.quoteListener==='function'`);attempt++)await wait(30);
        await client.evaluate(`window.quotePending=false;window.quoteListener()`);
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!${terms}`);attempt++)await wait(30);
        await client.evaluate(`window.holdAction=true;${terms}.click();document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
        for(let attempt=0;attempt<80&&!await client.evaluate(`typeof window.finishAction==='function'`);attempt++)await wait(30);
        await client.cmd("Network.enable");
        await client.cmd("Network.setBlockedURLs", { urls: ["https://checkout.stripe.com/*"] });
        const lateRequests=[];
        const stop=client.on(event=>{if(event.method==='Network.requestWillBeSent'&&event.params.request.url.startsWith('https://checkout.stripe.com/'))lateRequests.push(event.params.request.url)});
        await client.evaluate(`Date.now=()=>window.quote.expiresAt+120000;window.finishAction({url:'https://checkout.stripe.com/c/pay/cs_test_expired_delivery'})`);
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('[data-testid="delivery-payment-awaiting-result"]')`);attempt++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`),'Checking payment status');
        assert(await client.evaluate(`document.querySelector('[data-testid="delivery-payment-awaiting-result"]').getBoundingClientRect().bottom < innerHeight`), 'Pending payment guidance is visible near the quote heading');
        fs.writeFileSync(`/tmp/dbc-delivery-awaiting-payment-result-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data,"base64"));
        assert.deepEqual(lateRequests,[],'A first acceptance response cannot open Stripe after the current quote deadline');
        stop();
      }
      await client.cmd("Page.removeScriptToEvaluateOnNewDocument", {identifier});
      await client.cmd("Network.setBlockedURLs", {urls: []});
      console.log("PASS silent delivery quote retries and stale decision protection at 320 and 1280 px.");
      if (process.env.DBC_DELIVERY_SILENT_READ_ONLY === "1") return;
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    }
    if (process.env.DBC_DELIVERY_DECISION_FOCUS_ONLY === "1") {
      for (const [action, expected] of [["accept", "Confirmed"], ["decline", "Declined"]]) {
        const url=`http://127.0.0.1:${server.address().port}/?decision-focus=${action}`;
        await client.cmd("Page.navigate", { url });
        const control=`[data-testid="delivery-quote-${action}"]`;
        for(let i=0;i<100&&!await client.evaluate(`location.href===${JSON.stringify(url)}&&!!document.querySelector(${JSON.stringify(control)})`);i++)await wait(30);
        await client.evaluate(`if (${JSON.stringify(action)}==='accept') document.querySelector('[data-testid="delivery-quote-terms"] input').click()`);
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector(${JSON.stringify(control)})?.disabled===false`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(control)}).focus()`);
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector(${JSON.stringify(control)})`),true);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        for (let i=0;i<100&&await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`)!==expected;i++) await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`),expected);
        assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),"delivery-quote-stage","Keyboard focus follows the outcome when the decision action disappears");
      }
      console.log("PASS keyboard focus follows acceptance or decline to the live delivery quote outcome.");
      return;
    }
    if(process.env.DBC_DELIVERY_READ_RETRY_FOCUS_ONLY==="1"){
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:700,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?retry-focus=${width}`});
        for(let i=0;i<80&&!await client.evaluate('typeof window.quoteListener==="function"');i++)await wait(30);
        await client.evaluate(`window.reportedQuoteError=Error('Fixture interruption');window.quoteListener()`);
        const retry='[data-testid="delivery-quote-read-retry"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(retry)})`);i++)await wait(30);
        await client.evaluate(`const control=document.querySelector(${JSON.stringify(retry)});control.focus();control.click();window.quotePending=true;window.reportedQuoteError=null;window.quoteListener()`);
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.textContent?.trim()==='Checking quote…'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.textContent?.trim()==='Checking quote…'`),true,'A pending refresh keeps the active quote retry button');
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-disabled')`),'true');
        await client.evaluate(`window.quotePending=false;window.quoteListener()`);
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.textContent?.trim()==='Delivery quote'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.tagName`),'H3','Focus returns to the restored quote on success');
        assert.equal(await client.evaluate('window.actions.length'),0,'Checking quote status triggers no payment action');
      }
      console.log('PASS delivery quote read retries announce progress and return keyboard focus to the quote.');
      return;
    }
    if(process.env.DBC_DELIVERY_ACCEPT_READ_RACE_ONLY==="1"){
      const accept='[data-testid="delivery-quote-accept"]';
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(accept)})`);i++)await wait(30);
      await client.evaluate(`window.quote={...window.quote,availableAccountCreditPence:1000};window.quoteListener()`);
      await wait(50);
      await client.evaluate(`(()=>{
        window.holdAction=true;
        document.querySelector('[data-testid="delivery-quote-account-credit"] input').click();
        document.querySelector('[data-testid="delivery-quote-terms"] input').click();
        document.querySelector(${JSON.stringify(accept)}).click();
      })()`);
      for(let i=0;i<100&&!await client.evaluate('typeof window.finishAction==="function"');i++)await wait(30);
      await client.evaluate(`window.reportedQuoteError=Error('Subscription interrupted');window.quoteListener()`);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-read-retry"]')`);i++)await wait(30);
      await client.evaluate(`window.finishAction({url:'https://checkout.stripe.com/c/pay/cs_test_delivery'});window.holdAction=false`);
      await wait(60);
      assert.equal(await client.evaluate('location.hostname'),'127.0.0.1','A lost live quote cannot auto-redirect from the stale payment result');
      await client.evaluate(`window.reportedQuoteError=null;window.quoteListener()`);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(accept)})`);i++)await wait(30);
      const guarded=await client.evaluate(`({credit:document.querySelector('[data-testid="delivery-quote-account-credit"] input').disabled,decline:document.querySelector('[data-testid="delivery-quote-decline"]').disabled,label:document.querySelector(${JSON.stringify(accept)}).textContent})`);
      assert.equal(guarded.credit,true,'A delayed stale read cannot unlock the original credit choice');
      assert.equal(guarded.decline,true);
      assert.match(guarded.label,/Retry delivery confirmation/);
      await client.evaluate(`document.querySelector(${JSON.stringify(accept)}).click()`);
      for(let i=0;i<100&&!await client.evaluate('window.actions.length===2');i++)await wait(30);
      assert.deepEqual(await client.evaluate('window.actions.map(action=>action.args.useAccountCredit)'),[true,true]);
      console.log('PASS delivery acceptance preserves consent and credit choice when the quote read is interrupted.');
      return;
    }
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"rental-delivery-quote-card\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="delivery-quote-listings"] img')].forEach(image=>image.scrollIntoView({block:'center',behavior:'instant'}))`);
    const visibleListingPhotos = `Array.from(document.querySelectorAll('[data-testid="delivery-quote-listings"] img')).length===2&&Array.from(document.querySelectorAll('[data-testid="delivery-quote-listings"] img')).every(image=>image.complete&&image.naturalWidth>100&&image.naturalHeight>50&&Number(getComputedStyle(image).opacity)>.95)`;
    // CI can decode the full-size fixture photos late. Start the deadline
    // before waiting, and verify the actual painted opacity after decoding.
    const photoDeadline = Date.now() + 20000;
    let photosReady = false;
    while (Date.now() < photoDeadline) {
      photosReady = await client.evaluate(visibleListingPhotos);
      if (photosReady) break;
      await wait(50);
    }
    const photoDiagnostics = photosReady ? '' : await client.evaluate(`JSON.stringify([...document.querySelectorAll('[data-testid="delivery-quote-listings"] img')].map(image=>({src:image.getAttribute('src'),complete:image.complete,width:image.naturalWidth,height:image.naturalHeight,opacity:getComputedStyle(image).opacity})))`);
    assert.equal(photosReady, true, `Both local fixture photos must finish loading and fading in before visual inspection: ${photoDiagnostics}`);
    await client.evaluate(`document.fonts.ready`);
    assert.equal(await client.evaluate(`location.pathname`), "/", "the local delivery fixture route is loaded");
    assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="rental-delivery-quote-card"]')).fontFamily`), /Inter/, "the card uses the site sans role");
    assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`), true, "the vendored Inter face is loaded");
    const panelLayout = `(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),quote=card.querySelector('[data-testid="delivery-quote-summary-panel"]'),consent=card.querySelector('[data-testid="delivery-quote-consent-panel"]'),terms=card.querySelector('[data-testid="delivery-terms-review"]'),address=quote.querySelector('[data-testid="delivery-quote-courier-address"]'),service=[...consent.querySelectorAll('dt')].find(row=>row.textContent==='Service')?.parentElement.querySelector('dd'),quoteBox=quote.getBoundingClientRect(),termsBox=terms.getBoundingClientRect(),consentBox=consent.getBoundingClientRect();return{gaps:[termsBox.top-quoteBox.bottom,consentBox.top-termsBox.bottom],left:consentBox.left,right:consentBox.right,quoteLeft:quoteBox.left,quoteRight:quoteBox.right,termsAligned:termsBox.left===quoteBox.left&&termsBox.right===quoteBox.right,viewport:innerWidth,rows:[...consent.querySelectorAll('dt')].map(row=>row.textContent),address:address?.innerText,addresses:card.querySelectorAll('[data-testid="delivery-quote-courier-address"]').length,addressInSummary:quote.contains(address),addressRepeatedInConsent:consent.innerText.includes(address?.innerText??''),serviceCopy:service?.innerText,acceptInConsent:!!consent.querySelector('[data-testid="delivery-quote-accept"]'),termsCopy:terms?.innerText,acceptCopy:consent.querySelector('[data-testid="delivery-quote-terms"]')?.innerText};})()`;
    const assertPanels = panel => {
      assert(panel.gaps.every(gap=>gap>=12)&&panel.termsAligned&&panel.left===panel.quoteLeft&&panel.right===panel.quoteRight&&panel.right<=panel.viewport, `Quote, terms and consent should be separate, aligned surfaces: ${JSON.stringify(panel)}`);
      assert.deepEqual(panel.rows,['Service','Timing','Care']);
      assert.match(panel.address,/Trafalgar Square, London/);
      assert.equal(panel.addresses,1,'The live delivery address appears once in the quote summary');
      assert(panel.addressInSummary&&!panel.addressRepeatedInConsent&&panel.acceptInConsent,'The delivery address sits in the quote summary and acceptance refers to it without duplicating it');
      assert.match(panel.serviceCopy,/Return details are shown in your rental conversation/i);
      assert.doesNotMatch(panel.serviceCopy,/Trafalgar Square/i,'Service copy does not hard-code a return point that may conflict with the live address');
      assert.match(panel.acceptCopy,/I accept these delivery terms and the delivery address shown in the quote/i,'Consent names both the terms and the displayed delivery address');
      assert.match(panel.termsCopy,/Equipment setup is not included/i,'The delivery terms state clearly that DB Cinema does not set up gear');
      assert.doesNotMatch(panel.termsCopy,/we set up (?:the|your) kit|setup at your door/i,'Courier delivery never promises equipment setup');
    };
    for (const width of [320,390,768,1280,1440]) {
      const mobileWidth = width <= 390;
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: mobileWidth ? 844 : 900, deviceScaleFactor: 1, mobile: mobileWidth });
      await wait(100);
      const layout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),summary=card.querySelector('[data-testid="delivery-quote-summary-panel"]'),consent=card.querySelector('[data-testid="delivery-quote-consent-panel"]'),address=card.querySelector('[data-testid="delivery-quote-courier-address"]'),link=card.querySelector('[data-testid="delivery-terms-link"]'),summaryGlyph=summary.querySelector('[data-testid="delivery-card-aperture"]'),consentGlyph=consent.querySelector('[data-testid="delivery-terms-aperture"]');return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,card:card.getBoundingClientRect().toJSON(),summary:summary.getBoundingClientRect().toJSON(),consent:consent.getBoundingClientRect().toJSON(),address:address.getBoundingClientRect().toJSON(),addressText:address.innerText,summaryGlyph:summaryGlyph.getBoundingClientRect().toJSON(),consentGlyph:consentGlyph.getBoundingClientRect().toJSON(),linkHeight:link.getBoundingClientRect().height,linkVisible:getComputedStyle(link).visibility!=='hidden'&&getComputedStyle(link).display!=='none'};})()`);
      assertPanels(await client.evaluate(panelLayout));
      assert(layout.documentWidth <= layout.width && layout.card.right <= layout.width && layout.summary.right <= layout.width && layout.consent.right <= layout.width && layout.address.left >= layout.summary.left && layout.address.right <= layout.summary.right, `Delivery quote and address fit at requested ${width}px viewport (measured ${layout.width}px): ${JSON.stringify(layout)}`);
      if (width >= 1280) assert(layout.card.width >= 900, `The desktop delivery card uses the available chat width instead of remaining constrained to a narrow 48rem column: ${JSON.stringify(layout.card)}`);
      assert(layout.summaryGlyph.left >= layout.summary.left && layout.summaryGlyph.right <= layout.summary.right && layout.consentGlyph.left >= layout.consent.left && layout.consentGlyph.right <= layout.consent.right, `Both aperture glyphs stay inside their glass cards at ${width}px`);
      assert(layout.summaryGlyph.height >= 42 && layout.summaryGlyph.right <= layout.summary.left + layout.summary.width * .35, `The quote aperture is aligned on the left at ${width}px`);
      assert(await client.evaluate(`(()=>{const art=document.querySelector('[data-testid="delivery-card-aperture"]');const blades=art.querySelector('[data-testid="chat-aperture-blades"]');const orbit=art.querySelector('[data-testid="chat-aperture-orbit"]');return blades&&orbit&&getComputedStyle(blades).animationDirection==='normal'&&getComputedStyle(orbit).animationDirection==='reverse'})()`), `Blades and counter-rotating ring render at ${width}px`);
      assert(layout.linkVisible&&layout.linkHeight>=44, `The full delivery terms link remains visible and tappable at ${width}px`);
      const gallery = await client.evaluate(`(() => {
        const region = document.querySelector('[data-testid="delivery-quote-listings"]');
        const tiles = [...region.querySelectorAll('article')];
        const [first, second] = tiles.map(tile => tile.getBoundingClientRect());
        return {
          sharedRow: Math.abs(first.top - second.top) < 1 && second.left >= first.right,
          stacked: second.top >= first.bottom && Math.abs(first.left - second.left) < 1,
          fits: tiles.every(tile => tile.scrollWidth <= tile.clientWidth + 1),
          uncropped: tiles.every(tile => getComputedStyle(tile.querySelector('img')).objectFit === 'contain'),
          includesDetails: tiles.every(tile => tile.innerText.includes('Rental dates') && tile.innerText.includes('×')),
        };
      })()`);
      assert(gallery.fits && gallery.uncropped && gallery.includesDetails, `The shared gear panel contains complete, uncropped listing information at ${width}px`);
      assert(width >= 768 ? gallery.sharedRow : gallery.stacked, `The gear pairs share the available row and stack on phones at ${width}px`);
      assert(await client.evaluate(`(() => {
        const terms = document.querySelector('[data-testid="delivery-terms-review"]');
        const consent = document.querySelector('[data-testid="delivery-quote-consent-panel"]');
        const labels = [terms, consent].map(panel => {
          const ribbon = panel.querySelector('header > span');
          return ribbon && getComputedStyle(ribbon, '::after').backgroundImage.startsWith('repeating-linear-gradient');
        });
        return labels.every(Boolean) && terms.querySelector('a').getBoundingClientRect().bottom
          <= terms.querySelector('details').getBoundingClientRect().top + 1;
      })()`), `Delivery terms lead with the versioned link and both separate panels have etched gold headings at ${width}px`);
      assert(await client.evaluate(`(() => {
        const panel = document.querySelector('[data-testid="delivery-quote-consent-panel"]');
        const box = selector => panel.querySelector(selector).getBoundingClientRect();
        const termsLink = document.querySelector('[data-testid="delivery-terms-link"]');
        return termsLink.getBoundingClientRect().bottom <= box('header').top &&
          box('header').bottom <= box('dl').top &&
          box('dl').bottom <= box('[data-testid="delivery-quote-terms"]').top &&
          box('[data-testid="delivery-quote-terms"]').bottom <= box('[data-testid="delivery-quote-accept"]').top &&
          box('[data-testid="delivery-quote-accept"]').bottom <= box('[data-testid="delivery-quote-decline"]').top;
      })()`), `The full terms, details and consent appear in the intended order at ${width}px`);
      const fullSize = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
      const screenshot = Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png",captureBeyondViewport:true,clip:{x:0,y:0,width,height:Math.ceil(fullSize.height),scale:1}})).data,"base64");
      fs.writeFileSync(`/tmp/dbc-delivery-quote-terms-${width}.png`, screenshot);
      if (width === 320) fs.writeFileSync("/tmp/dbc-delivery-card-mobile-full.png", screenshot);
      if (width === 1440) fs.writeFileSync("/tmp/dbc-delivery-card-1440-full.png", screenshot);
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    await wait(100);
    assertPanels(await client.evaluate(panelLayout));
    const mobile = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),measure=selector=>card?.querySelector(selector)?.getBoundingClientRect().height;return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,card:card?.getBoundingClientRect().toJSON(),stage:card?.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,termsHeight:measure('[data-testid="delivery-quote-terms"]'),acceptHeight:measure('[data-testid="delivery-quote-accept"]'),declineHeight:measure('[data-testid="delivery-quote-decline"]'),copy:card?.innerText}})()`);
    assert.equal(mobile.stage, "Review your quote");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]').getAttribute('role')`), "status", "quote state changes are announced to assistive technology");
    await client.evaluate(`window.quote={...window.quote,deliveryAddress:'1 Example Street, London SW1A 1AA'};window.quoteListener()`);
    const postcodeLayout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),postcode=card.querySelector('[data-testid="delivery-quote-postcode"]'),address=card.querySelector('[data-testid="delivery-quote-courier-address"]');return {text:postcode?.textContent,address:address?.innerText,right:postcode?.getBoundingClientRect().right,cardRight:card.getBoundingClientRect().right,scrollWidth:document.documentElement.scrollWidth}})()`);
    assert.equal(postcodeLayout.text, "SW1A 1AA", "the quote summary shows the actual delivery postcode when provided");
    await client.evaluate(`window.quote={...window.quote,deliveryAddress:'1 Example Street, London sw1a1aa'};window.quoteListener()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-postcode"]')?.textContent`),'SW1A 1AA','Compact postcodes use the readable UK format');
    await client.evaluate(`window.quote={...window.quote,deliveryAddress:'1 Example Street SW1A 1AA (previous site: EC1A 1BB)'};window.quoteListener()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-postcode"]')`),null,'An ambiguous address does not present an arbitrary postcode as the destination');
    await client.evaluate(`window.quote={...window.quote,deliveryAddress:'1 Example Street, London SW1A 1AA'};window.quoteListener()`);
    assert.match(postcodeLayout.address,/1 Example Street, London SW1A 1AA/,'the complete live address remains visible before acceptance');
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
    await client.evaluate(`document.querySelector('[data-testid="delivery-terms-review"] summary').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});
    assert(await client.evaluate(`(()=>{const control=document.querySelector('[data-testid="delivery-terms-review"] summary');return document.activeElement===control&&getComputedStyle(control).outlineStyle!=='none'})()`),'The quote terms disclosure has visible keyboard focus');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-terms-review"] details').open`),true,'The real quote terms open by keyboard');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').checked`),false,'Opening quote terms does not accept them');
    for (const width of [320, 390, 768, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: width <= 390 ? 844 : 900, deviceScaleFactor: 1, mobile: width <= 390 });
      await client.evaluate(`(()=>{window.quote={...window.quote,termsText:'Delivery note: '+('LONGUNBROKENREFERENCE'.repeat(12))};window.quoteListener();document.querySelector('[data-testid="delivery-terms-review"] details').open=true})()`);
      const noteLayout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),details=card.querySelector('[data-testid="delivery-terms-review"] details'),copy=card.querySelector('[data-testid="delivery-quote-terms-copy"]'),noSetup=[...card.querySelectorAll('[data-testid="delivery-terms-review"] p')].some(item=>item.textContent?.includes('Equipment setup is not included.'));return{viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,card:card.getBoundingClientRect().toJSON(),details:details.getBoundingClientRect().toJSON(),copy:{left:copy.getBoundingClientRect().left,right:copy.getBoundingClientRect().right,scrollWidth:copy.scrollWidth,clientWidth:copy.clientWidth},noSetup}})()`);
      assert(noteLayout.documentWidth <= width && noteLayout.card.right <= width && noteLayout.details.right <= width && noteLayout.copy.right <= noteLayout.details.right + 1 && noteLayout.copy.scrollWidth <= noteLayout.copy.clientWidth + 1, `Long delivery notes wrap without widening the chat at ${width}px: ${JSON.stringify(noteLayout)}`);
      assert.equal(noteLayout.noSetup, true, "The delivery card keeps the clear no-setup statement while displaying long notes");
      const pageSize = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
      fs.writeFileSync(`/tmp/dbc-delivery-long-note-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.ceil(pageSize.height), scale: 1 } })).data, "base64"));
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    assert(mobile.copy.includes("Delivery is confirmed after payment.") && mobile.copy.includes("Trafalgar Square"));
    assert.match(mobile.copy, /2\s*–\s*4 Jan 2030/);
    assert.match(mobile.copy, /3\s*–\s*5 Jan 2030/, "each listing shows its own dates, rather than implying a single delivery window");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-shared-dates"]')`), false, 'Different item dates never become a shared date');
    const courierDates = `document.querySelector('[data-testid="delivery-quote-courier-dates"]')?.innerText`;
    assert.match(await client.evaluate(courierDates), /Delivery dates[\s\S]*2 Jan 2030 · 3 Jan 2030/);
    assert.doesNotMatch(await client.evaluate(courierDates), /Collection dates?/);
    const deliverySchedule = `document.querySelector('[data-testid="delivery-quote-courier-dates"] details')`;
    assert.equal(await client.evaluate(`${deliverySchedule}.open`),false,"Item mapping starts collapsed");
    await client.evaluate(`${deliverySchedule}.querySelector('summary').focus()`);
    assert(await client.evaluate(`document.activeElement===${deliverySchedule}.querySelector('summary')`));
    await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:"\r"});
    await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
    await wait(50);
    assert.equal(await client.evaluate(`${deliverySchedule}.open`),true);
    assert.deepEqual(await client.evaluate(`[...${deliverySchedule}.querySelectorAll(':scope > ul > li')].map(row=>row.innerText.replace(/\\s+/g,' '))`),["2 Jan 2030 Sony FX3 camera","3 Jan 2030 Sony 24–70mm lens ×2"]);
    assert(await client.evaluate(`${deliverySchedule}.querySelector('summary').getBoundingClientRect().height >= 44 && document.documentElement.scrollWidth <= innerWidth`));
    await client.evaluate(`${deliverySchedule}.scrollIntoView({block:'center',behavior:'instant'})`);
    fs.writeFileSync('/tmp/dbc-renter-delivery-date-items-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`${deliverySchedule}.open=false`);
    await client.evaluate(`window.quote={...window.quote,deliveryLegs:'round_trip'};window.quoteListener()`);
    assert.match(await client.evaluate(courierDates), /Collection dates[\s\S]*4 Jan 2030 · 5 Jan 2030/);
    await client.evaluate(`window.mixedQuoteItems=window.quote.items;window.quote={...window.quote,items:window.quote.items.map(item=>({...item,end:window.quote.items[1].end}))};window.quoteListener()`);
    assert.match(await client.evaluate(courierDates), /Delivery dates[\s\S]*2 Jan 2030 · 3 Jan 2030[\s\S]*Collection date\s+5 Jan 2030/);
    await client.evaluate(`window.quote={...window.quote,deliveryLegs:'one_way',items:window.mixedQuoteItems};window.quoteListener()`);
    await client.evaluate(`window.savedQuoteItems=window.quote.items;window.quote={...window.quote,items:window.quote.items.map(item=>({...item,start:window.quote.items[0].start,end:window.quote.items[0].end}))};window.quoteListener()`);await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-shared-dates"]').innerText`), /Rental dates[\s\S]*2\s*–\s*4 Jan 2030/i);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-shared-dates"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);
    fs.writeFileSync('/tmp/dbc-delivery-shared-dates-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-listings"]').innerText`), /Rental dates/, 'Shared dates are not duplicated on each item');
    assert.match(await client.evaluate(courierDates), /Delivery date[\s\S]*2 Jan 2030/);
    assert.doesNotMatch(await client.evaluate(courierDates), /Collection date/);
    await client.evaluate(`window.quote={...window.quote,deliveryLegs:'round_trip',termsText:'Courier collection at the agreed return time.'};window.quoteListener();document.querySelector('[data-testid="delivery-terms-review"] details').open=false;document.activeElement?.blur()`);
    assert.match(await client.evaluate(courierDates), /Collection date[\s\S]*4 Jan 2030/);
    const fixedLayout = (await client.cmd('Page.getLayoutMetrics')).cssContentSize;
    fs.writeFileSync('/tmp/dbc-delivery-round-trip-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:320,height:Math.ceil(fixedLayout.height),scale:1}})).data,'base64'));
    await client.evaluate(`window.quote={...window.quote,deliveryLegs:'collection_only'};window.quoteListener()`);
    assert.match(await client.evaluate(courierDates), /Collection date[\s\S]*4 Jan 2030/);
    assert.doesNotMatch(await client.evaluate(courierDates), /Delivery date/);
    await client.evaluate(`window.quote={...window.quote,status:'failed'};window.quoteListener()`);
    assert.equal(await client.evaluate(courierDates),undefined,'A failed quote stops showing proposed courier dates');
    await client.evaluate(`window.quote={...window.quote,status:'awaiting_acceptance'};window.quoteListener()`);
    await client.evaluate(`window.quote={...window.quote,stale:true};window.quoteListener()`);
    assert.equal(await client.evaluate(courierDates),undefined,'A stale quote cannot label the current rental dates as confirmed courier dates');
    await client.evaluate(`window.quote={...window.quote,stale:false};window.quoteListener()`);
    await client.evaluate(`window.quote={...window.quote,deliveryLegs:'one_way'};window.quoteListener()`);
    await client.evaluate(`window.quote={...window.quote,items:window.savedQuoteItems};window.quoteListener()`);await wait(50);
    await client.evaluate(`window.quote={...window.quote,items:window.quote.items.map((item,index)=>({...item,pickupTime:index?'11:30':'09:00',returnTime:index?'19:00':'18:00'}))};window.quoteListener()`);
    const bookedTimes = await client.evaluate(`document.querySelector('[data-testid="delivery-quote-listings"]').innerText`);
    assert.match(bookedTimes, /Start 09:00 · Return 18:00 London time/);
    assert.match(bookedTimes, /Start 11:30 · Return 19:00 London time/);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').innerText`), /Courier timing will be confirmed by the team/);
    await client.evaluate(`window.timedQuoteItems=window.quote.items;window.quote={...window.quote,items:window.quote.items.map((item,index)=>index?item:({...item,start:Date.UTC(2030,2,31),end:Date.UTC(2030,3,1),pickupTime:'01:30'}))};window.quoteListener()`);
    const adjustedTimes = await client.evaluate(`document.querySelector('[data-testid="delivery-quote-listings"]').innerText`);
    assert.match(adjustedTimes,/Start to confirm · Return 18:00 London time/);
    assert.doesNotMatch(adjustedTimes,/01:30/);
    await client.evaluate(`window.quote={...window.quote,items:window.quote.items.map(item=>({...item,start:Date.UTC(2030,6,2,23,30),end:Date.UTC(2030,6,4,23,30)}))};window.quoteListener()`);
    assert.match(await client.evaluate(courierDates),/Delivery date[\s\S]*2 Jul 2030/,'The display uses the stored day label across BST');
    assert.doesNotMatch(await client.evaluate(courierDates),/3 Jul 2030/);
    await client.evaluate(`window.quote={...window.quote,items:window.timedQuoteItems};window.quoteListener()`);
    const separateTermsLink = await client.evaluate(`(()=>{const label=document.querySelector('[data-testid="delivery-quote-terms"]');const link=document.querySelector('[data-testid="delivery-terms-link"]');return {href:link?.getAttribute('href'),target:link?.target,rel:link?.rel,checked:label.querySelector('input').checked,separate:!label.contains(link),highlighted:getComputedStyle(link).textDecorationLine.includes('underline'),height:link.getBoundingClientRect().height,copy:document.querySelector('[data-testid="delivery-terms-review"]')?.innerText}})()`);
    assert.match(separateTermsLink.href, /^\/legal\/delivery-disclaimer\?version=/);
    assert.equal(separateTermsLink.target, "_blank");
    assert.equal(separateTermsLink.rel, "noopener noreferrer");
    assert.equal(separateTermsLink.checked, false, "consent starts unchecked");
    assert.equal(separateTermsLink.separate, true, "the full-terms link is not nested inside the consent label");
    assert.equal(separateTermsLink.highlighted, true, "the standalone terms link is visibly highlighted");
    assert(separateTermsLink.height >= 44, "the full-terms link meets the touch target");
    assert.match(separateTermsLink.copy,/Equipment setup is not included/);
    await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="delivery-terms-link"]');link.addEventListener('click',event=>event.preventDefault(),{once:true});link.click()})()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').checked`), false, "opening the full terms does not consent on the renter's behalf");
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
    assert.deepEqual(listingPhotos.sources, ["/fixture-camera.jpg", "/fixture-lens.jpg"]);
    assert.notEqual(listingPhotos.sources[0], listingPhotos.sources[1], "each fixture item uses a distinct local photo");
    assert(listingPhotos.loaded.every(Boolean), `Local fixture photos decode at full image dimensions inside the chat card: ${JSON.stringify(listingPhotos)}`);
    const listingLayout = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="delivery-quote-listings"] article')].map(item=>{const bounds=item.getBoundingClientRect(),image=item.querySelector('img').getBoundingClientRect(),copy=item.querySelector('p').getBoundingClientRect();return{fits:item.scrollWidth<=item.clientWidth+1,imageLeft:image.left,copyLeft:copy.left,imageRight:image.right,copyRight:copy.right,itemLeft:bounds.left,itemRight:bounds.right}}))()`);
    assert(listingLayout.every(item=>item.fits&&item.imageLeft>=item.itemLeft-1&&item.imageRight<=item.copyLeft+1&&item.copyRight<=item.itemRight+1),`Listing photos and text do not overlap or overflow at phone width: ${JSON.stringify(listingLayout)}`);
    assert.match(listingPhotos.copy, /£25\.00/);
    assert.match(listingPhotos.copy, /Member saving: £5\.00/);
    assert.equal(listingPhotos.outside, 0, "listing photos stay inside the chat card and are not attached to its header");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').disabled`), true, "Delivery requires terms acceptance");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').textContent.trim()`), 'Decline this delivery quote', 'Declining only rejects this delivery quote');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').textContent.trim()`), 'Accept & continue to payment', 'The action says it opens a payment step rather than charging immediately');
    const creditLabel = `document.querySelector('[data-testid="delivery-quote-account-credit"]').innerText`;
    await client.evaluate(`window.quote={...window.quote,availableAccountCreditPence:8000};window.quoteListener()`);
    assert.match(await client.evaluate(creditLabel), /Apply up to £25\.00/, 'The displayed credit offer is capped at this quote, even when the balance is larger');
    assert.doesNotMatch(await client.evaluate(creditLabel), /£80\.00/, 'The full balance is never presented as applicable to this quote');
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-account-credit"] input').click()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').textContent.trim()`), 'Accept & use account credit');
    assert.match(await client.evaluate(creditLabel), /Apply £25\.00.*Card due £0\.00/s);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').innerText`), /credit is checked again.*may need to pay the rest/i, 'A credit estimate cannot promise a fully funded quote if the balance changes');
    await client.evaluate(`window.quote={...window.quote,availableAccountCreditPence:900};window.quoteListener()`);
    assert.match(await client.evaluate(creditLabel), /Apply £9\.00.*Card due £16\.00/s, 'A reduced balance produces the current credit/card split');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').textContent.trim()`), 'Accept & continue to payment');
    for (const width of [320, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: width === 320 });
      const layout = await client.evaluate(`(() => {
        const label = document.querySelector('[data-testid="delivery-quote-account-credit"]');
        label.scrollIntoView({ block: 'center', behavior: 'instant' });
        const bounds = label.getBoundingClientRect();
        return { width: innerWidth, height: bounds.height, right: bounds.right, overflow: label.scrollWidth > label.clientWidth };
      })()`);
      assert(layout.height >= 44 && layout.right <= layout.width && !layout.overflow, `${width}px fits the credit and card figures and keeps a comfortable tap target`);
      fs.writeFileSync(`/tmp/dbc-delivery-credit-split-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format:"png" })).data, "base64"));
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
    assert.equal(await client.evaluate('window.actions.length'), 0, 'Selecting credit or viewing the quote does not submit an action');
    await client.evaluate(`window.quote={...window.quote,availableAccountCreditPence:0};window.quoteListener()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-account-credit"] input')?.checked`), true, 'The selected credit option remains accessible when the balance drops to zero');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').innerText`), /Untick this option to pay by card/);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-account-credit"] input').click()`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-account-credit"]')`), false, 'The renter can remove the unavailable credit selection');
    const termsLink = await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="delivery-terms-link"]');return {href:link?.getAttribute('href'),target:link?.target,rel:link?.rel,visible:link?.getBoundingClientRect().height>0}})()`);
    assert.deepEqual(termsLink, {href:"/legal/delivery-disclaimer?version=2026-10-delivery-v2",target:"_blank",rel:"noopener noreferrer",visible:true}, "The highlighted link opens the versioned delivery terms without leaving the quote");
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-delivery-quote-card"] svg').length > 0`),true,'the delivery quote includes its custom courier glyph');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"] svg')?.closest('[data-testid="delivery-quote-summary-panel"]') != null`),true,'the delivery glyph is contained in the quote card rather than duplicating the Gaffer avatar');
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
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?collection=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"rental-delivery-quote-card\\\"]')"); attempt++) await wait(50);
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-consent-panel\\\"]')"); attempt++) await wait(50);
    const collectionOnlyCopy = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),consent=card?.querySelector('[data-testid="delivery-quote-consent-panel"]'),stage=card?.querySelector('[data-testid="delivery-quote-stage"]');return{copy:card?.innerText,addressLabel:card?.querySelector('[data-testid="delivery-quote-courier-address"] p')?.textContent,stage:stage?.parentElement?.innerText,service:consent?.innerText}})()`);
    assert.equal(collectionOnlyCopy.addressLabel, "Collection address", "A collection-only quote labels the renter address as the courier collection address");
    assert.match(collectionOnlyCopy.copy, /Return collection/);
    assert.match(collectionOnlyCopy.service, /Courier collection on return/);
    assert.match(collectionOnlyCopy.service, /accept these delivery terms and the collection address/);
    assert.match(collectionOnlyCopy.copy, /The courier collects packed gear/);
    assert.doesNotMatch(collectionOnlyCopy.copy, /Delivery address|We deliver the gear/);
    await client.evaluate(`document.querySelector('[data-testid="rental-delivery-quote-card"]').scrollIntoView({block:'start',behavior:'instant'})`);
    fs.writeFileSync("/tmp/dbc-delivery-collection-390.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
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
    await client.evaluate(`document.querySelector('[data-testid="delivery-terms-link"]').focus()`);
    assert(await client.evaluate(`document.activeElement===document.querySelector('[data-testid="delivery-terms-link"]')&&getComputedStyle(document.activeElement).outlineStyle!=='none'`), 'keyboard users can focus the highlighted full-terms link');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`document.activeElement===document.querySelector('[data-testid="delivery-terms-review"] summary')`), 'the quote-specific terms disclosure follows the standalone link');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`document.activeElement===document.querySelector('[data-testid="delivery-quote-terms"] input')`), 'the next keyboard stop is the consent control');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="delivery-quote-accept"]');return document.activeElement===button&&button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'keyboard users can see focus on acceptance');
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    await wait(50);
    assert.deepEqual(await client.evaluate("window.actions[0]"), { ref: "rentalDelivery.accept", args: { token: "fixture-renter", id: "fixture-quote", accepted: true, useAccountCredit: false } });
    assert.match(await client.evaluate("document.body.innerText"), /delivery is confirmed/i);

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-decline\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`window.failDecline='[CONVEX A(rentalDelivery:decline)] [Request ID: fixture] Server Error';document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-decline"]').click()`);await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]')?.textContent??''`),/couldn't confirm whether the quote was declined/i,'A lost decline response does not imply it failed');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').disabled`),true,'An uncertain decline cannot be followed by a contradictory acceptance');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').disabled`),true);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').textContent`),/Retry decline/);
    await client.evaluate(`window.failDecline=false`);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').click()`);
    await wait(50);
    assert.deepEqual(await client.evaluate('window.actions.map(action=>action.ref)'),['rentalDelivery.decline','rentalDelivery.decline']);
    const declined = await client.evaluate(`({copy:document.body.innerText,accept:!!document.querySelector('[data-testid="delivery-quote-accept"]'),decline:!!document.querySelector('[data-testid="delivery-quote-decline"]')})`);
    assert.match(declined.copy, /Quote declined/);
    assert.match(declined.copy, /this quote made no changes to your rental/i);
    assert.doesNotMatch(declined.copy, /rental stays collection-only/i, 'An old declined quote does not claim the current fulfilment');
    assert.equal(declined.accept || declined.decline, false, "A declined quote cannot be acted on while the subscription catches up");

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?review=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\"delivery-quote-accept\"]')"); attempt++) await wait(50);
    for (const [state, expected] of [["creating_checkout", /credit reserved/i], ["checkout_open", /credit reserved/i], ["paid", /credit used/i], ["failed", /account credit released: £10\.00/i], ["expired", /check your account credit balance/i], ["declined", /check your account credit balance/i]]) {
      await client.evaluate(`window.quote={...window.quote,status:${JSON.stringify(state)},creditAppliedPence:1000,cardDuePence:1500};window.quoteListener()`);
      const creditText=await client.evaluate(`document.querySelector('[data-testid="delivery-credit-status"]')?.textContent`);
      assert.match(creditText,expected,`${state} must accurately describe the credit lifecycle`);
      if(state!=="paid")assert.doesNotMatch(creditText,/credit used/i,`${state} is not proof that credit was consumed`);
      if(state==="failed") { await client.evaluate(`document.querySelector('[data-testid="delivery-quote-message-team"]').click()`); assert.equal(await client.evaluate(`window.teamMessages`),1,"Failed delivery payment offers the current chat composer"); }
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
    await client.evaluate(`window.quote={...window.quote,status:'paid',paymentReviewRequired:false};window.quoteListener()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`), "Confirmed");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-payment-review"]')`), false);
    const paidDeliveryTerms = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),link=card.querySelector('[data-testid="delivery-terms-link"]');return{count:card.querySelectorAll('[data-testid="delivery-terms-link"]').length,href:link?.getAttribute('href'),copy:card.querySelector('[data-testid="delivery-terms-review"]')?.innerText,accept:!!card.querySelector('[data-testid="delivery-quote-accept"]')};})()`);
    assert.equal(paidDeliveryTerms.count,1,'Confirmed delivery retains one full terms link');
    assert.equal(paidDeliveryTerms.href,'/legal/delivery-disclaimer?version=2026-10-delivery-v2');
    assert.match(paidDeliveryTerms.copy,/Equipment setup is not included\./);
    assert.equal(paidDeliveryTerms.accept,false,'Confirmed delivery cannot be accepted again');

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
    await client.evaluate(`window.quote={...window.quote,paymentReviewRequired:true};window.quoteListener()`);
    const reviewingReceipt = await client.evaluate(`({
      stage:document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,
      review:document.querySelector('[data-testid="delivery-payment-review"]')?.textContent,
      pay:!!document.querySelector('[data-testid="delivery-quote-payment-link"],[data-testid="delivery-quote-accept"]'),
      handover:!!document.querySelector('[data-testid="delivery-quote-view-handover"]')
    })`);
    assert.equal(reviewingReceipt.stage,'Payment under review');
    assert.match(reviewingReceipt.review,/Your payment needs checking/);
    assert.equal(reviewingReceipt.pay||reviewingReceipt.handover,false);
    await client.evaluate(`window.quote={...window.quote,paymentReviewRequired:false};window.quoteListener()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`),'Confirmed','A matching settled receipt restores confirmation');

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?processing=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-accept\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    await wait(50);
    await client.evaluate(`window.quote={...window.quote,status:'failed'};window.quoteListener()`);
    const failed = await client.evaluate(`({stage:document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,processing:!!document.querySelector('[data-testid="delivery-payment-processing"]'),copy:document.body.innerText})`);
    assert.equal(failed.stage, "Payment failed");
    assert.equal(failed.processing, false, "A failed update replaces the transient processing message");
    assert.match(failed.copy, /This quote made no changes to your rental\. Ask the team for a fresh quote/);

    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?unknown=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-accept\\\"]')"); attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-accept"]').click()`); await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-payment-review"]').innerText`), /payment needs checking.*delivery is not confirmed/i, 'Unknown responses require review, not a repeated acceptance');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-accept"]')`), false);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-decline"]')`), false);
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?checkout=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("location.search==='?checkout=1' && document.readyState==='complete' && !!document.querySelector('[data-testid=\\\"delivery-quote-payment-link\\\"]')"); attempt++) await wait(50);
    assert.equal(await client.evaluate("location.search"), "?checkout=1", "Inspect the new desktop document, not the previous mobile state during navigation");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('link[rel="stylesheet"]')?.sheet`); attempt++) await wait(50);
    assert(await client.evaluate(`!!document.querySelector('link[rel="stylesheet"]')?.sheet`), "The fixture stylesheet must load before checking the touch target");
    const desktop = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-delivery-quote-card"]'),link=card?.querySelector('[data-testid="delivery-quote-payment-link"]');return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,stage:card?.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,linkHeight:link?.getBoundingClientRect().height,tag:link?.tagName}})()`);
    assert.equal(desktop.stage, "Payment due");
    assert(desktop.documentWidth <= 1440 && desktop.linkHeight >= 44 && desktop.tag === "BUTTON", `Payment check remains clear and touch sized: ${JSON.stringify(desktop)}`);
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
    fs.writeFileSync("/tmp/dbc-delivery-quote-card-1440.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    for (const [width, credit] of [[320, true], [1440, false]]) {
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
    await client.evaluate(`window.actions=[];window.quote={...window.quote,status:'creating_checkout',hasPaymentSession:false,useAccountCredit:true,creditAppliedPence:1000,cardDuePence:1500};window.mountQuote('fixture-quote','recovery-session');window.quoteListener?.()`);
    await wait(100);
    const recovery = await client.evaluate(`({button:document.querySelector('[data-testid="delivery-quote-payment-link"]')?.textContent,terms:!!document.querySelector('[data-testid="delivery-quote-terms"]')})`);
    assert.match(recovery.button, /Continue to secure payment · £15\.00/);
    assert.equal(recovery.terms, false, "Retry before payment link creation preserves prior agreement");
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-payment-link"]').click()`);
    await wait(50);
    assert.deepEqual(await client.evaluate('window.actions'), [{ ref: "rentalDelivery.accept", args: { token: "recovery-session", id: "fixture-quote", accepted: true, useAccountCredit: true } }], "Retry before link creation reuses the saved credit choice");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?checkout=1&expire=1` });
    for (let attempt = 0; attempt < 100 && await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent !== 'Checking payment status'`); attempt++) await wait(50);
    const expiredCheckout = await client.evaluate(`(()=>({stage:document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,paymentLink:!!document.querySelector('[data-testid="delivery-quote-payment-link"]'),copy:document.body.innerText}))()`);
    assert.equal(expiredCheckout.stage, "Checking payment status", `The card updates at Stripe's checkout deadline: ${JSON.stringify(expiredCheckout)}`);
    assert.equal(expiredCheckout.paymentLink, false, "an expired Stripe link is no longer actionable even if quote reconciliation has not run yet");
    assert.match(expiredCheckout.copy, /Wait for the result of this payment before trying again/);
    assert.doesNotMatch(expiredCheckout.copy, /fresh quote|no longer current/i);
    fs.writeFileSync("/tmp/dbc-delivery-awaiting-payment-result.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data,"base64"));
    await client.evaluate(`window.quote={...window.quote,status:'expired'};window.quoteListener()`);
    for(let i=0;i<80&&await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent!=='Quote expired'`);i++)await wait(30);
    assert.match(await client.evaluate(`document.body.innerText`), /Ask the rental team for a fresh quote/);
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?checkout=1&late=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`location.search.includes('late=1') && !!document.querySelector('[data-testid="delivery-quote-payment-link"]')`); attempt++) await wait(50);
    await client.evaluate(`window.holdAction=true;document.querySelector('[data-testid="delivery-quote-payment-link"]').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`typeof window.finishAction === 'function'`); attempt++) await wait(30);
    await client.evaluate(`Date.now=()=>window.quote.checkoutExpiresAt+1000;window.finishAction({url:'https://checkout.stripe.com/c/pay/cs_test_delivery'})`);
    await wait(70);
    assert.equal(await client.evaluate(`location.hostname`), "127.0.0.1", "an expired checkout does not open Stripe after a delayed response");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`), "Checking payment status");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?checkout=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=\\\"delivery-quote-payment-link\\\"]')"); attempt++) await wait(50);
    // The payment action appears as soon as the quote clock is ready, just before
    // the passive effect installs its visibility listener. Let that effect commit
    // before simulating a suspended tab, then wait for the next render.
    await wait(100);
    await client.evaluate(`Date.now=()=>window.quote.checkoutExpiresAt+1000;document.dispatchEvent(new Event('visibilitychange'))`);
    for (let attempt = 0; attempt < 20 && await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent !== 'Checking payment status'`); attempt++) await wait(50);
    const resumedAfterDeadline = await client.evaluate(`(()=>({stage:document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,now:Date.now(),checkoutExpiresAt:window.quote.checkoutExpiresAt,serverNow:window.quote.serverNow}))()`);
    assert.equal(resumedAfterDeadline.stage, "Checking payment status", `resuming a suspended tab refreshes the 60-second checkout deadline after the visibility listener is active: ${JSON.stringify(resumedAfterDeadline)}`);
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
    await client.evaluate(`window.failAccept='[CONVEX A(rentalDelivery:accept)] [Request ID: fixture] Server Error';document.querySelector('[data-testid="delivery-quote-account-credit"] input').click();document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-account-credit"] input').disabled`),true,'An opaque server error keeps the original payment choice');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').disabled`),true,'An uncertain acceptance cannot be followed by a contradictory decline');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').textContent`),/Retry delivery/);
    await client.evaluate(`window.failAccept='No account credit is currently available.';document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    await wait(100);
    assert.deepEqual(await client.evaluate('window.actions.map(action=>action.args.useAccountCredit)'),[true,true],'A retry sends the identical credit choice');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-account-credit"] input').disabled`),false,'A definite rejection allows the renter to change their choice');
    await client.evaluate(`window.actions=[];window.holdAction=true;window.originalActionTimer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>window.originalActionTimer(fn,ms===45000?20:ms,...args);document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    await wait(100);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').textContent`), /Retry delivery/, 'A stalled payment preparation unlocks the existing retry');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').disabled`),true,'The expired browser wait does not allow a contradictory decline');
    await client.evaluate(`window.setTimeout=window.originalActionTimer;window.finishAction({paid:true});window.holdAction=false;window.failAccept='No account credit is currently available.';document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]').textContent`),'Review your quote','A late result cannot replace the retry outcome');
    assert.deepEqual(await client.evaluate('window.actions.map(action=>action.args.useAccountCredit)'),[true,true],'A stalled request is retried using the original payment choice');
    await client.evaluate(`window.actions=[];window.holdAction=true;window.setTimeout=(fn,ms,...args)=>window.originalActionTimer(fn,ms===45000?20:ms,...args);document.querySelector('[data-testid="delivery-quote-decline"]').click()`);
    await wait(100);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-decline"]').textContent`),/Retry decline/,'A stalled decline unlocks the existing retry');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-accept"]').disabled`),true,'An uncertain decline still blocks acceptance');
    await client.evaluate(`window.setTimeout=window.originalActionTimer;window.finishAction({ok:true});window.holdAction=false`);
    await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]').textContent`),'Declined','The original late receipt confirms the decline without another write');
    assert.deepEqual(await client.evaluate('window.actions.map(action=>action.ref)'),['rentalDelivery.decline']);
    await client.evaluate(`window.mountQuote('retry-finished','fixture-renter')`);
    for (let attempt=0;attempt<100&&!await client.evaluate(`window.latestQuoteQuery?.id==='retry-finished' && !!document.querySelector('[data-testid="delivery-quote-terms"] input')`);attempt++) await wait(50);
    await client.evaluate(`window.actions=[]`);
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
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-accept"]')`); attempt++) await wait(50);
    await client.evaluate(`window.holdAction=true;document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-accept"]').click()`);await wait(50);
    await client.evaluate(`window.quote={...window.quote,stale:true};window.quoteListener()`);await wait(100);
    // A prior action response can arrive after the realtime query reports a different outcome.
    await client.evaluate(`window.finishAction({paid:true})`);await wait(50);
    const staleResponse=await client.evaluate(`({stage:document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent,copy:document.querySelector('[data-testid="rental-delivery-quote-card"]')?.innerText})`);
    assert.equal(staleResponse.stage,'Rental changed','A late successful response cannot replace the authoritative changed-rental status');
    assert.doesNotMatch(staleResponse.copy,/delivery is confirmed/i);
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-accept"]')`);attempt++) await wait(50);
    await client.evaluate(`window.holdAction=true;const originalTimer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>originalTimer(fn,ms===45000?100:ms,...args);document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-accept"]').click();window.quote={...window.quote,status:'paid'};window.quoteListener()`);
    await wait(200);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`),'Confirmed','The authoritative paid state wins while the browser waits');
    assert.equal(await client.evaluate(`!!document.querySelector('[role="alert"]')`),false,'A timed-out request does not show a retry error after confirmation');
    await client.evaluate(`window.quote={...window.quote,id:'paid-after-timeout',status:'awaiting_acceptance',serverNow:Date.now(),expiresAt:Date.now()+60000};window.mountQuote('paid-after-timeout')`);
    for (let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-accept"]')`);attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="delivery-quote-terms"] input').click();document.querySelector('[data-testid="delivery-quote-accept"]').click()`);
    for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[role="alert"]')`);i++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]')?.textContent ?? ''`),/retry with the same payment choice/i);
    const beforeLateReceipt = await client.evaluate('window.actions.length');
    await client.evaluate(`window.finishAction({paid:true});window.holdAction=false`);
    for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent==='Confirmed'`);i++)await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="delivery-quote-stage"]')?.textContent`),'Confirmed','The original paid acknowledgement can recover a timed-out acceptance');
    assert.equal(await client.evaluate('window.actions.length'),beforeLateReceipt,'Recovery does not send another acceptance');
    await client.evaluate(`window.quote={...window.quote,status:'paid'};window.quoteListener()`);
    await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[role="alert"]')`),false,'Confirmation clears an earlier retry error');
    console.log("PASS renter delivery quote card: 320–1440px fit, one-way/round-trip/collection-only copy, clickable full terms, consent and payment states, loaded listing photos, 44px controls, and checkout-link expiry; synthetic quote only.");
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    server.close();
    await wait(100);
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
