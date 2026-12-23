const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const esbuild = require("esbuild");
const postcss = require("postcss");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const image = "https://hygglo.imgix.net/products/73d7d0_sony-fx-3-4k-mirrorless-full-frame-cinema-camera-audio-handle-24-70mm-f28-g-master-zoom-lens-set-gmaster-g-master-sony-fx3-fx3-a7siii-a7s-iii-a7-siii-alpha-camera-cannon-nikon-fuji.jpg?cs=strip&fm=pjpg&q=70";
const addition = { id: "fixture-addition", status: "awaiting_payment", title: "Sony FX3 camera", qty: 1, amount: 90, rentalCharge: 40, benefitSaving: 5, benefitLabel: "Encore · 10%", existingCheckoutBalance: 0, imageSources: [image], securityCharge: 50, requiresAcceptance: true, securityPolicyVersion: "legacy-deposit", savedCardLimit: 50, priorSavedCardLimit: 0, depositAmount: 50, priorDeposit: 0, holdTotal: 50, url: "https://checkout.stripe.com/c/pay/fixture", expiresAt: Date.now() + 3600000 };

(async () => {
  const root = path.resolve(__dirname, "..");
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{RentalAdditionApproval}from'./src/components/rentals/RentalAdditionApproval';const root=createRoot(document.getElementById('root'));window.mountAddition=(bookingId='fixture-booking',token='fixture-renter')=>root.render(<RentalAdditionApproval token={token} bookingId={bookingId} onReply={draft=>window.replyDraft=draft}/>);window.mountAddition();`;
  const bundle = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", define: { "process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY": JSON.stringify("pk_test_fixture") }, plugins: [{ name: "addition-card-fixture", setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@stripe\/stripe-js|@\/lib\/pricing|@\/lib\/rentalPresentation|@\/lib\/chatLinks|@\/lib\/renterFacingError|@\/components\/SmartImage|\.\.\.\/\.\.\/\.\.\/shared\/rentalSecurity|\.\.\.\/\.\.\/\.\.\/shared\/savedCardSecurity)$/ }, args => args.path === "@/components/SmartImage" ? ({path:path.join(root,"src/components/SmartImage.tsx")}) : ({ path: args.path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "js", resolveDir: root, contents: args.path === "convex/react"
      ? `export const useQueries=queries=>Object.fromEntries(Object.keys(queries).map(key=>[key,window.addition]));export const useMutation=action=>async args=>{window.quoteCalls.push({action,args});if(window.holdQuote)return new Promise(resolve=>{window.finishQuote=resolve});if(window.staleQuote)throw Error('quote changed');return {accepted:true}};export const useAction=action=>async args=>{window.actionCalls.push(action);window.actionArgs=args;if(window.holdAction)return await new Promise(resolve=>{window.finishAction=resolve});if(window.loseResponse)throw Error('Failed to fetch');return window.syntheticActionResult??{}};`
      : args.path === "@cvx/_generated/api" ? `export const api={rentalAdditionState:{customerState:'customerState',acceptAdditionQuote:'acceptAdditionQuote'},rentalAdditions:{acceptEquipmentSecurity:'acceptEquipmentSecurity',continueAcceptedQuote:'continueAcceptedQuote',resumeByCustomer:'resumeByCustomer',useAccountCredit:'useAccountCredit'}};`
      : args.path === "@stripe/stripe-js" ? `export const loadStripe=async()=>{window.stripeLoads=(window.stripeLoads??0)+1;if(window.holdStripe)await new Promise(resolve=>window.releaseStripe=resolve);return {confirmCardPayment:async()=>{window.bankApprovals=(window.bankApprovals??0)+1;return {}}}};`
      : args.path === "@/lib/pricing" ? `export const formatGbp=value=>'£'+Number(value).toFixed(2);`
      : args.path === "@/lib/rentalPresentation" ? `export const rentalTitle=value=>value;`
      : args.path === "@/lib/chatLinks" ? `export const approvedStripeCheckoutUrl=value=>value?.startsWith('https://checkout.stripe.com/')?value:null;`
      : args.path === "@/lib/renterFacingError" ? `export const renterFacingError=(error,fallback)=>error?.message??fallback;`
      : args.path === "@/components/SmartImage" ? `import{createElement}from'react';export function SmartImage({src,alt,className}){return createElement('img',{src,alt,className})}`
      : args.path.endsWith("rentalSecurity") ? `export const ASSESSMENT_SECURITY_POLICY_VERSION='assessment-v1';export const isSetupIntentSecurityPolicy=()=>false;`
      : `export const securityAmendmentConsentText=()=> 'Fixture terms';` }));
  } }] });
  const css = await postcss([require("@tailwindcss/postcss")({ base: root })]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(root, "public", request.url))); }
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync(path.join(root,"src/app/fonts.css"),"utf8")+"\n"+css.css+'\nbody{font-family:Inter,"Inter Fallback",sans-serif}'); }
    response.setHeader("content-type", "text/html");
    const requiresAcceptance = !request.url.includes("after-consent");
    const status = new URL(request.url, "http://localhost").searchParams.get("status") || addition.status;
    const expiresAt = request.url.includes("expiring") ? Date.now() + 500 : request.url.includes("no-deadline") ? null : Date.now() + 3600000;
    const serverNow = Date.now();
    const creditOptIn = request.url.includes("full-credit");
    const creditChoiceBeforePayment = request.url.includes("before-payment");
    const creditReviewRequired = request.url.includes("credit-review");
    const paymentReviewRequired = request.url.includes("payment-review");
    const quoteConfirmation = creditChoiceBeforePayment ? {
      quoteAcceptanceEnabled: true, quoteAcceptanceRequired: false,
      quoteAcceptanceSnapshot: "fixture-accepted-quote", quoteAcceptanceDeadline: expiresAt,
      amount: 40, securityCharge: 0, holdTotal: 0,
      creditAppliedPence: creditOptIn ? 4000 : 0,
    } : {};
    response.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="background:#151515;color:#eee"><div id="root"></div><script>window.actionCalls=[];window.quoteCalls=[];window.addition=${JSON.stringify({ ...addition, ...quoteConfirmation, requiresAcceptance, status, sessionId: ["requires_action", "paid", "held", "failed"].includes(status) ? "cs_fixture" : undefined, expiresAt, securityAcceptanceDeadline: expiresAt, creditChoiceDeadline: expiresAt, serverNow, availableAccountCreditPence: 500, creditOptIn, creditChoiceBeforePayment, creditReviewRequired, paymentReviewRequired, cardDuePence: creditOptIn ? 0 : 9000 })};if(location.search.includes('clock-skew'))Date.now=()=>${serverNow}+86400000;</script><script src="/bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-addition-card-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.CHROME_BIN || "/opt/google/chrome/chrome" })).chrome;
  let client;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port);
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    if (process.env.DBC_ADDITION_ACTION_TIMEOUT_ONLY === "1") {
      for (const action of ["credit", "security"]) {
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/${action==="credit"?"after-consent":""}` });
        const button = action==="credit" ? `document.querySelector('[data-testid="addition-use-account-credit"]')`
          : `[...document.querySelectorAll('button')].find(element=>element.textContent.includes('Accept updated security terms'))`;
        for(let attempt=0;attempt<100&&!await client.evaluate(`!!(${button})`);attempt++)await wait(30);
        assert(await client.evaluate(`!!(${button})`));
        await client.evaluate(`(() => {
          const timer=window.setTimeout;
          window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?180:ms,...args);
          window.holdAction=true;
          ${action==="security"?"document.querySelector('input[type=checkbox]').click()":""}
        })()`);
        await client.evaluate(`(${button}).click()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`document.body.innerText.includes("We couldn't confirm")`);attempt++)await wait(30);
        assert.match(await client.evaluate('document.body.innerText'),/We couldn't confirm/);
        assert.equal(await client.evaluate('window.actionCalls.length'),1);
        await client.evaluate(`window.finishAction({applied:true,status:"held"})`);
        await wait(50);
        assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Payment recorded and the item was added|security response was recorded/i,'A late imperative result cannot confirm stale equipment changes');
      }
      console.log("PASS equipment credit and security responses time out without applying stale results.");
      return;
    }
    if (process.env.DBC_ADDITION_MISSING_PAYMENT_ONLY === "1") {
      for (const [width, url, switching] of [[320,null,false],[1280,"https://other.invalid/pay",false],[390,null,true]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent` });
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`);i++)await wait(30);
        assert(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`), "A current secure link is initially available");
        await client.evaluate(`window.addition={...window.addition,url:${JSON.stringify(url)},fundingSwitchPending:${switching},sessionId:'cs_fixture'};window.mountAddition()`);
        await wait(60);
        const card = await client.evaluate(`(() => {
          const panel=document.querySelector('[data-testid="rental-addition-card"]');
          const recovery=[...panel.querySelectorAll('button')].find(button=>button.textContent.includes('Ask about this payment'));
          return {
            copy:panel.innerText,
            payment:!!panel.querySelector('[data-testid="addition-payment-link"]'),
            reply:!!recovery,
            accessible:!recovery||recovery.getBoundingClientRect().height>=44&&panel.scrollWidth<=panel.clientWidth+1,
          };
        })()`);
        assert(!card.payment&&card.accessible);
        assert.doesNotMatch(card.copy,/Total due|Card payment due/i);
        if (switching) {
          assert.match(card.copy,/checking the original card payment/i);
          assert.doesNotMatch(card.copy,/secure card payment link isn.t available/i);
          assert.equal(card.reply,false);
        } else {
          assert.match(card.copy,/secure card payment link isn.t available/i);
          assert.equal(card.reply,true,"Missing and malformed payment URLs offer a chat recovery action");
          await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Ask about this payment')).click()`);
          assert.match(await client.evaluate("window.replyDraft"),/check the payment link/i);
          assert.equal(await client.evaluate("window.actionCalls.length"),0);
          fs.writeFileSync(`/tmp/dbc-addition-payment-unavailable-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        }
      }
      console.log("PASS missing addition payment recovery and pending funding switch at mobile and desktop widths.");
      return;
    }
    if (process.env.DBC_ADDITION_BANK_RECOVERY_ONLY === "1") {
      const button = `[...document.querySelectorAll('button')].find(button=>/Continue bank approval|Processing update/.test(button.textContent))`;
      for (const [width, scenario] of [[320,"session-changed"], [390,"withdrawn"], [390,"stripe-timeout"], [1280,"timeout"], [1280,"current"]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?status=requires_action&scenario=${scenario}` });
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!(${button})`);attempt++)await wait(30);
        await client.evaluate(`(() => {
          const schedule=window.setTimeout;
          window.setTimeout=(run,delay,...args)=>schedule(run,delay===45000?200:delay,...args);
          window.holdAction=true;
          window.holdStripe=${scenario !== "session-changed"};
          (${button}).click();
        })()`);
        for(let attempt=0;attempt<80&&!await client.evaluate('typeof window.finishAction==="function"');attempt++)await wait(25);
        assert.equal(await client.evaluate('window.actionArgs.expectedSessionId'),'cs_fixture');
        if (scenario === "timeout") {
          for(let attempt=0;attempt<80&&!await client.evaluate(`!!(${button}) && !(${button}).disabled`);attempt++)await wait(25);
          assert.match(await client.evaluate('document.body.innerText'),/couldn.t confirm the equipment update/i);
        }
        if (scenario === "session-changed") {
          await client.evaluate(`window.addition={...window.addition,sessionId:'cs_other'};window.mountAddition();`);
          await wait(60);
        }
        await client.evaluate(`window.holdAction=false;window.syntheticActionResult={status:'held'};window.finishAction({status:'requires_action',clientSecret:'fixture-bank-approval'})`);
        if (scenario === "withdrawn" || scenario === "current" || scenario === "stripe-timeout") {
          for(let attempt=0;attempt<80&&!await client.evaluate('typeof window.releaseStripe==="function"');attempt++)await wait(25);
          assert.equal(await client.evaluate('window.stripeLoads'),1);
          if (scenario === "withdrawn") {
            await client.evaluate(`window.addition={...window.addition,status:'withdrawing'};window.mountAddition();`);
            await wait(60);
          }
          if (scenario === "stripe-timeout") {
            for(let attempt=0;attempt<80&&!await client.evaluate(`!!(${button}) && !(${button}).disabled`);attempt++)await wait(25);
            assert.match(await client.evaluate('document.body.innerText'),/couldn.t confirm the equipment update/i,'A slow Stripe loader returns control before bank approval starts');
          }
          await client.evaluate('window.releaseStripe()');
        }
        if (scenario === "current") {
          for(let attempt=0;attempt<80&&!await client.evaluate('window.actionCalls.length===2');attempt++)await wait(25);
          assert.equal(await client.evaluate('window.bankApprovals'),1,'The exact current session still opens bank approval');
          assert.equal(await client.evaluate('window.actionCalls.length'),2,'A successful bank approval resumes the same session once');
          assert.equal(await client.evaluate('window.actionArgs.expectedSessionId'),'cs_fixture');
        } else {
          assert.equal(await client.evaluate('window.bankApprovals??0'),0,'A stale or timed-out result never opens bank approval');
          assert.deepEqual(await client.evaluate('window.actionCalls'),['resumeByCustomer'],'No second settlement occurs from a stale response');
        }
        assert(await client.evaluate('document.documentElement.scrollWidth <= innerWidth'));
      }
      console.log("PASS exact and stale equipment bank approval recovery at 320, 390 and 1280 px.");
      return;
    }
    if (process.env.DBC_ADDITION_STALE_CONTINUE_ONLY === "1") {
      await client.cmd("Network.enable");
      await client.cmd("Network.setBlockedURLs", { urls: ["https://checkout.stripe.com/*"] });
      const checkoutRequests = [];
      client.on(event => {
        if (event.method === "Network.requestWillBeSent" && event.params.request.url.startsWith("https://checkout.stripe.com/")) checkoutRequests.push(event.params.request.url);
      });
      for (const [width, change] of [[320, "status"], [1280, "scope"], [390, "verification"]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?continue-test=${width}` });
        for (let attempt = 0; attempt < 80 && !await client.evaluate(`!!document.querySelector('[data-testid="rental-addition-card"]')`); attempt++) await wait(30);
        await client.evaluate(`window.addition={...window.addition,status:'prepared',quoteAcceptanceEnabled:true,quoteAcceptanceRequired:false,quoteAcceptanceSnapshot:'fixture-accepted-quote',quoteAcceptanceDeadline:Date.now()+60000};window.mountAddition()`);
        const button = `[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Continue equipment update'))`;
        for (let attempt = 0; attempt < 80 && !await client.evaluate(`!!(${button})`); attempt++) await wait(30);
        await client.evaluate(`window.holdAction=true;(${button}).click()`);
        for (let attempt = 0; attempt < 80 && !await client.evaluate('typeof window.finishAction==="function"'); attempt++) await wait(30);
        assert.deepEqual(await client.evaluate('window.actionCalls'), ['continueAcceptedQuote']);
        const changePayload = change === "status" ? { status: "withdrawing" }
          : change === "scope" ? { id: "replacement-addition" } : { pickupVerificationRequired: true };
        await client.evaluate(`window.addition={...window.addition,...${JSON.stringify(changePayload)}};window.mountAddition()`);
        await wait(100);
        await client.evaluate(`window.finishAction({status:'awaiting_payment',url:'https://checkout.stripe.com/c/pay/cs_test_addition_continue'})`);
        await wait(120);
        assert.deepEqual(checkoutRequests, [], 'An earlier equipment checkout response cannot navigate after status, scope or verification changes');
        if (change === "verification") {
          assert.match(await client.evaluate("document.body.innerText"), /verification needed for the added item/i);
          assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"], [data-testid="addition-use-account-credit"]')`), false);
          fs.writeFileSync("/tmp/dbc-rental-addition-verification-390.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
        }
      }
      console.log("PASS stale equipment continuation links stay closed across status and scope changes.");
      return;
    }
    if (process.env.DBC_ADDITION_STALE_CREDIT_REDIRECT_ONLY === "1") {
      await client.cmd("Network.enable");
      await client.cmd("Network.setBlockedURLs", { urls: ["https://checkout.stripe.com/*"] });
      const checkoutRequests = [];
      client.on(event => {
        if (event.method === "Network.requestWillBeSent" && event.params.request.url.startsWith("https://checkout.stripe.com/")) checkoutRequests.push(event.params.request.url);
      });
      const selector = '[data-testid="addition-use-account-credit"]';
      for (const [width, status] of [[320, "withdrawing"], [1280, "paid"]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?width=${width}` });
        for (let attempt = 0; attempt < 80 && !await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`); attempt++) await wait(30);
        await client.evaluate(`window.holdAction=true;document.querySelector(${JSON.stringify(selector)}).click()`);
        for (let attempt = 0; attempt < 80 && !await client.evaluate('typeof window.finishAction==="function"'); attempt++) await wait(30);
        await client.evaluate(`window.addition={...window.addition,status:${JSON.stringify(status)}};window.mountAddition()`);
        for (let attempt = 0; attempt < 80 && await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`); attempt++) await wait(30);
        await client.evaluate(`window.finishAction({status:'awaiting_payment',url:'https://checkout.stripe.com/c/pay/cs_test_addition_credit'})`);
        await wait(120);
        assert.deepEqual(checkoutRequests, [], 'An old checkout response cannot navigate after the current equipment update stops being payable');
      }
      console.log("PASS stale equipment credit links stay closed after withdrawal or payment.");
      return;
    }
    await client.cmd("Page.addScriptToEvaluateOnNewDocument", { source: "window.errors=[];window.addEventListener('error',event=>window.errors.push(event.message));" });
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-charge-breakdown"]')`); attempt++) await wait(50);
    await client.evaluate(`document.fonts.ready`);
    assert.equal(await client.evaluate(`location.pathname`), "/", "explicit local addition fixture route");
    assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="rental-addition-card"]')).fontFamily`), /Inter/, "site sans font role");
    assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`), true, "vendored site font loaded");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-quote-acceptance"]')`), false, "disabled feature leaves existing card unchanged");
    await client.evaluate(`window.addition={...window.addition,requiresAcceptance:false,start:Date.UTC(2030,0,5),end:Date.UTC(2030,0,5),pickupTime:'10:00',returnTime:'18:00',quoteAcceptanceRequired:true,quoteAcceptanceSnapshot:'quote-v1'};window.mountAddition()`);await wait(100);
    const quoteDates = await client.evaluate(`document.querySelector('[data-testid="addition-quote-acceptance"] p').textContent`);
    assert.equal(quoteDates,"Rental dates: 5 Jan 2030","A one-day equipment quote shows the date once");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`),false,"payment button is hidden until confirmation");
    const quoteSize=(await client.cmd('Page.getLayoutMetrics')).cssContentSize;
    fs.writeFileSync('/tmp/dbc-addition-quote-acceptance-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:320,height:Math.ceil(quoteSize.height),scale:1}})).data,'base64'));
    await client.evaluate(`window.staleQuote=true;document.querySelector('[data-testid="addition-quote-acceptance"] button').click()`);await wait(100);
    assert.match(await client.evaluate('document.body.innerText'),/quote changed or could not be confirmed/i);
    assert.equal(await client.evaluate(`window.quoteCalls[0].args.expectedSnapshot`),'quote-v1');
    await client.evaluate(`(() => {
      const schedule=window.setTimeout.bind(window);
      window.setTimeout=(run,delay,...args)=>schedule(run,delay===45000?150:delay,...args);
      window.staleQuote=false;
      window.holdQuote=true;
      document.querySelector('[data-testid="addition-quote-acceptance"] button').click();
    })()`);
    await wait(240);
    assert.match(await client.evaluate('document.body.innerText'),/quote changed or could not be confirmed/i);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="addition-quote-acceptance"] button').disabled`),false,"a stalled consent receipt releases the quote card");
    await client.evaluate('window.finishQuote({accepted:true});window.holdQuote=false');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`),false,"a late receipt cannot bypass the current quote gate");
    await client.evaluate(`document.querySelector('[data-testid="addition-quote-acceptance"] button').click()`);
    await wait(80);
    assert.deepEqual(await client.evaluate('window.quoteCalls[1].args'), await client.evaluate('window.quoteCalls[2].args'),"retry reconfirms the identical snapshot");
    await client.evaluate(`window.addition={...window.addition,status:'prepared',quoteAcceptanceEnabled:true,quoteAcceptanceRequired:false,quoteAcceptanceDeadline:Date.now()+60000};window.mountAddition();window.holdAction=true`);
    const continueButton = `[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Continue equipment update'))`;
    for (let attempt=0;attempt<30&&!await client.evaluate(`(${continueButton})?.disabled===false`);attempt++) await wait(30);
    await client.evaluate(`(${continueButton}).click()`);
    await wait(240);
    assert.match(await client.evaluate('document.body.innerText'), /payment status needs checking/i);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Message the team').click()`);
    assert.match(await client.evaluate('window.replyDraft'), /check the status of the equipment/i);
    const currentUrl = await client.evaluate('location.href');
    await client.cmd("Network.enable");
    await client.cmd("Network.setBlockedURLs", { urls: ["https://checkout.stripe.com/*"] });
    await client.evaluate(`window.finishAction({url:'https://checkout.stripe.com/c/pay/cs_test_addition_continue'});window.holdAction=false`);
    await wait(80);
    assert.equal(await client.evaluate('location.href'), currentUrl, "an overdue payment action cannot send the renter away");
    assert.equal(await client.evaluate(`(${continueButton}).disabled`), false, "the current confirmed quote remains available for a fresh payment check");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="addition-charge-breakdown"]')`);attempt++)await wait(50);
    for (let attempt=0;attempt<100&&!await client.evaluate(`(()=>{const image=document.querySelector('[data-testid="rental-addition-card"] img');return image?.complete&&image.naturalWidth>0})()`);attempt++) await wait(100);
    assert(await client.evaluate(`document.querySelector('[data-testid="rental-addition-card"] img')?.naturalWidth>0`), "real SmartImage loads the listing image");
    let fullSize=(await client.cmd('Page.getLayoutMetrics')).cssContentSize;
    fs.writeFileSync('/tmp/dbc-addition-card-mobile-full.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:320,height:Math.ceil(fullSize.height),scale:1}})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});await wait(100);
    assert(await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-addition-card"]'),rect=card.getBoundingClientRect();return rect.width<=768&&card.scrollWidth<=card.clientWidth+1})()`), "desktop card remains contained and does not stretch across the page");
    fullSize=(await client.cmd('Page.getLayoutMetrics')).cssContentSize;fs.writeFileSync('/tmp/dbc-addition-card-desktop-full.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:1280,height:Math.ceil(fullSize.height),scale:1}})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:740,deviceScaleFactor:1,mobile:true});await wait(100);
    const renderedImages = await client.evaluate(`Array.from(document.querySelectorAll('img[alt$="listing photo"]')).map(node=>node.getAttribute('src'))`);
    assert.deepEqual(renderedImages, [image], `the addition card shows its actual listing photo; rendered ${JSON.stringify(await client.evaluate(`({body:document.body.textContent,fixture:window.addition,html:document.querySelector('#root')?.innerHTML,errors:window.errors,scripts:[...document.scripts].map(script=>({src:script.src,text:script.textContent.slice(0,80)})),resources:performance.getEntriesByType('resource').map(resource=>resource.name).filter(name=>name.includes('bundle'))})`))}`);
    assert.match(await client.evaluate("document.body.textContent"), /Added rental charge/);
    assert.match(await client.evaluate("document.body.textContent"), /£40\.00/);
    assert.match(await client.evaluate("document.body.textContent"), /Encore · 10% · £5\.00 already applied/);
    assert.match(await client.evaluate("document.body.textContent"), /Additional refundable security/);
    assert.match(await client.evaluate("document.body.textContent"), /£50\.00/);
    assert.match(await client.evaluate("document.querySelector('[data-testid=addition-total-due]').textContent"), /£90\.00/);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`), false, "payment stays locked until the required security terms are accepted");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="addition-payment-locked"]').textContent`), /Accept the updated security terms/);
    assert.equal(await client.evaluate("document.documentElement.scrollWidth>innerWidth"), false, "the addition quote fits a 320px phone");
    const layout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-addition-card"]'),image=card.querySelector('img').getBoundingClientRect(),title=card.querySelector('h3').nextElementSibling.querySelector('p').getBoundingClientRect(),summary=card.querySelector('summary').getBoundingClientRect(),label=card.querySelector('input[type=checkbox]').closest('label').getBoundingClientRect(),action=[...card.querySelectorAll('button')].find(button=>button.textContent.includes('Accept updated security terms'));return{fits:card.scrollWidth<=card.clientWidth+1,imageRight:image.right,titleLeft:title.left,summaryHeight:summary.height,labelHeight:label.height,disabled:action.disabled}})()`);
    assert(layout.fits&&layout.imageRight<=layout.titleLeft+1&&layout.summaryHeight>=44&&layout.labelHeight>=44&&layout.disabled,`Photo, consent and controls fit without bypassing consent: ${JSON.stringify(layout)}`);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-addition-card"]').textContent`),/Accepting continues the equipment update and may open secure payment/i,'Security acceptance explains its immediate continuation');
    await client.evaluate(`document.querySelector('[data-testid="rental-addition-card"] summary').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="rental-addition-card"] input[type=checkbox]');return document.activeElement===input&&getComputedStyle(input.closest('label')).outlineStyle!=='none'&&!input.checked})()`),'Consent is keyboard reachable and visibly focused without being selected');
    fs.writeFileSync("/tmp/dbc-rental-addition-card-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    assert.equal(await client.evaluate("document.documentElement.scrollWidth>innerWidth"), false, "the addition quote fits desktop");
    fs.writeFileSync("/tmp/dbc-rental-addition-card-desktop.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="addition-payment-link"]').getAttribute('href')`), "https://checkout.stripe.com/c/pay/fixture");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="addition-payment-link"]').getBoundingClientRect().height>=44`), true, "the payment action is comfortably tappable on mobile");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="addition-use-account-credit"]').textContent`), 'Use credit & continue', 'the credit action indicates it continues immediately');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="addition-use-account-credit"]').parentElement.textContent`), /check the current payment first.*confirmed immediately.*secure card payment/i, 'the credit action explains both possible consequences');
    for(const creditWidth of [1280,320]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width:creditWidth,height:900,deviceScaleFactor:1,mobile:creditWidth===320});await wait(50);
      const creditLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-addition-card"]'),button=card.querySelector('[data-testid="addition-use-account-credit"]'),bounds=card.getBoundingClientRect(),action=button.getBoundingClientRect();return{width:document.documentElement.scrollWidth,cardRight:bounds.right,actionRight:action.right,height:action.height}})()`);
      assert(creditLayout.width<=creditWidth&&creditLayout.actionRight<=creditLayout.cardRight&&creditLayout.height>=44,`Credit action fits at ${creditWidth}px: ${JSON.stringify(creditLayout)}`);
      await client.evaluate(`document.querySelector('[data-testid="addition-use-account-credit"]').scrollIntoView({block:'center'})`);await wait(50);fs.writeFileSync(`/tmp/dbc-addition-credit-action-${creditWidth}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="addition-use-account-credit"]');button.focus();return button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'Credit action has visible keyboard focus');
    await client.evaluate(`document.querySelector('[data-testid="addition-use-account-credit"]').click()`);await wait(50);assert.equal(await client.evaluate('window.actionCalls[0]'),'useAccountCredit');assert.deepEqual(await client.evaluate('window.actionArgs'),{token:'fixture-renter',bookingId:'fixture-booking',additionId:'fixture-addition',expectedAmount:90,expectedRentalCharge:40,expectedSecurityCharge:50});
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?expiring=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`); attempt++) await wait(20);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-use-account-credit"]')`), true, "a current quote offers available credit");
    await wait(650);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"], [data-testid="addition-use-account-credit"]')`), false, "expiration removes both payment and credit actions without a server update");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="addition-quote-expired"]')?.innerText`), /expired.*check your payment before paying again/i);
    assert.match(await client.evaluate(`document.body.innerText`), /Previous quoted total/, "an expired quote no longer presents the amount as due");
    fs.writeFileSync("/tmp/dbc-rental-addition-expired-fixture.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?expiring=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-locked"]')`); attempt++) await wait(20);
    await wait(650);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-locked"], input[type="checkbox"]')`), false, "expired security terms cannot be accepted");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?no-deadline=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-quote-expired"]')`); attempt++) await wait(20);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"], [data-testid="addition-use-account-credit"], [data-testid="addition-payment-locked"]')`), false, "missing deadlines fail closed, including security acceptance");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?full-credit=1&expiring=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-credit-processing"]')`); attempt++) await wait(20);
    await wait(650);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-quote-expired"], [data-testid="addition-payment-link"]')`), false, "a fully credit-funded update in settlement is not labeled expired or offered a card payment");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="addition-credit-status"]')?.innerText`), /credit is reserved/i, "pending settlement must not present credit as spent");
    for (const width of [320, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?status=prepared&before-payment` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-use-account-credit"]')`); attempt++) await wait(20);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`), false);
      await client.evaluate(`window.holdAction=true;document.querySelector('[data-testid="addition-use-account-credit"]').click()`);
      for (let attempt = 0; attempt < 80 && !await client.evaluate('typeof window.finishAction==="function"'); attempt++) await wait(20);
      assert.deepEqual(await client.evaluate('window.actionCalls'), ['useAccountCredit']);
      assert.equal(await client.evaluate('window.actionArgs.expectedSessionId'), undefined);
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?status=prepared&before-payment&full-credit` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-credit-processing"]')`); attempt++) await wait(20);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`), false);
      fs.writeFileSync(`/tmp/dbc-rental-addition-credit-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }
    for (const status of ["applied", "applied_draft"]) {
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?full-credit=1&status=${status}` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-credit-status"]')`); attempt++) await wait(20);
      const creditStatus = await client.evaluate(`document.querySelector('[data-testid="addition-credit-status"]')?.innerText`);
      assert.match(creditStatus, /credit was used.*confirmed item update/i, `${status} reflects consumed credit`);
      assert.doesNotMatch(creditStatus, /reserved|once it is confirmed/i);
    }
    for (const status of ["paid", "requires_action", "held", "applied"]) {
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?status=${status}&expiring=1` });
      await wait(700);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-quote-expired"]')`), false, `${status} is never presented as expired`);
      assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="addition-charge-breakdown"]').innerText`), /total due|card payment due/i, `${status} must not demand an already processed payment`);
    }
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-use-account-credit"]')`); attempt++) await wait(20);
    await client.evaluate(`window.syntheticActionResult={status:'held',applied:true};document.querySelector('[data-testid="addition-use-account-credit"]').click()`);
    await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/Payment recorded and the item was added/);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Account credit applied and the item was added/, 'A card payment that completed first is not falsely described as credit spending');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-use-account-credit"]')`); attempt++) await wait(20);
    await client.evaluate(`window.loseResponse=true;document.querySelector('[data-testid="addition-use-account-credit"]').click()`);await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/couldn't confirm the payment update.*before trying again/i);
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-use-account-credit"]')`); attempt++) await wait(20);
    assert.equal(await client.evaluate(`(()=>{const before=Date.now();Date.now=()=>before+7200000;document.querySelector('[data-testid="addition-use-account-credit"]').click();return window.actionCalls.length})()`), 0, "a stale credit button must not invoke an action after its deadline");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-locked"]')`); attempt++) await wait(20);
    await client.evaluate(`document.querySelector('input[type="checkbox"]').click()`);
    await wait(30);
    assert.equal(await client.evaluate(`(()=>{const before=Date.now();Date.now=()=>before+7200000;[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Accept updated security terms')).click();return window.actionCalls.length})()`), 0, "stale security acceptance must not invoke an action after its deadline");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?clock-skew=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`); attempt++) await wait(20);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"]')`), true, "a phone clock one day fast does not expire a server-current quote");
    await client.evaluate(`(()=>{const before=Date.now();Date.now=()=>before+7200000;document.dispatchEvent(new Event('visibilitychange'));})()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-quote-expired"]')`); attempt++) await wait(20);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-link"], [data-testid="addition-use-account-credit"]')`), false, "returning after a long sleep removes expired actions even if the monotonic clock paused");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-locked"]')`); attempt++) await wait(20);
    await client.evaluate(`window.loseResponse=true;document.querySelector('input[type="checkbox"]').click();[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Accept updated security terms')).click()`);await wait(50);
    assert.equal(await client.evaluate(`window.actionCalls.includes('acceptEquipmentSecurity')`),true);
    assert.match(await client.evaluate('document.body.innerText'),/couldn't confirm the equipment update.*before trying again/i);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/your current order is unchanged/i);
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?status=requires_action` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent.includes('Continue bank approval'))`); attempt++) await wait(20);
    await client.evaluate(`window.loseResponse=true;[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Continue bank approval')).click()`);await wait(50);
    assert.equal(await client.evaluate(`window.actionCalls.includes('resumeByCustomer')`),true);
    assert.match(await client.evaluate('document.body.innerText'),/couldn't confirm the equipment update.*before trying again/i);
    for (const status of ["paid", "held", "failed"]) {
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?status=${status}` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent.includes('Continue equipment update'))`); attempt++) await wait(20);
      assert.match(await client.evaluate('document.body.innerText'),/Continue equipment update/,`${status} describes a mutating continuation`);
      assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Check payment status/,`${status} does not imply this is read-only`);
      assert.equal(await client.evaluate('window.actionCalls.length'),0,'Viewing the item update has no side effect');
      await client.evaluate(`window.syntheticActionResult={status:'held'};[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Continue equipment update')).click()`);await wait(50);
      assert.deepEqual(await client.evaluate('window.actionCalls'),['resumeByCustomer']);
      assert.deepEqual(await client.evaluate('window.actionArgs'),{token:'fixture-renter',bookingId:'fixture-booking',additionId:'fixture-addition',expectedSessionId:'cs_fixture'});
      assert.match(await client.evaluate('document.body.innerText'),/Items added to your order/);
    }
    for (const outcome of ["scheduled", "draft_applied", "awaiting_payment", "refund_pending"]) {
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/after-consent?status=paid` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent.includes('Continue equipment update'))`); attempt++) await wait(20);
      await client.evaluate(`window.syntheticActionResult={status:${JSON.stringify(outcome)}};[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Continue equipment update')).click()`); await wait(50);
      const text = await client.evaluate('document.body.innerText');
      if (["scheduled", "draft_applied"].includes(outcome)) assert.match(text, /Items added to your order/);
      else if (outcome === "awaiting_payment") { assert.match(text, /Payment is still needed.*ask the team/i); assert.doesNotMatch(text, /using the link above/i); }
      else assert.doesNotMatch(text, /Items added to your order/);
    }
    for (const status of ["withdrawing", "refund_pending", "refund_failed", "refund_review"]) {
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?status=${status}` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="addition-withdrawal-status"]')`); attempt++) await wait(50);
      const state = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="addition-withdrawal-status"]');return {text:card?.innerText, actions:card?.querySelectorAll('a,button,input').length, image:card?.querySelector('img')?.getAttribute('src'), width:document.documentElement.scrollWidth}})()`);
      const expectedStage = {
        withdrawing: /Withdrawing equipment addition/,
        refund_pending: /Addition refund processing/,
        refund_failed: /Addition refund needs review/,
        refund_review: /Addition refund needs review/,
      };
      assert.match(state.text, expectedStage[status], `The renter can distinguish the exact withdrawal state: ${status}`);
      assert.doesNotMatch(state.text, /Addition withdrawn|refund (?:has been|was) (?:issued|completed)/i);
      assert.match(state.text, /will not be added/);
      assert.equal(state.actions, 0, `${status} must not offer payment or renewed acceptance`);
      assert.equal(state.image, image);
      assert(state.width <= 320, `${status} must fit a narrow phone`);
      if (status === "refund_review") {
        assert.match(state.text, /team is checking/);
        assert.doesNotMatch(state.text, /refund (?:has been|was) (?:issued|completed)/i);
        fs.writeFileSync("/tmp/dbc-addition-refund-review-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      }
    }
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?credit-review` });
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="addition-credit-review"]')`);attempt++)await wait(20);
    assert.match(await client.evaluate("document.body.textContent"), /checking your credit/i);
    assert.equal(await client.evaluate(`document.querySelectorAll('a,button,input').length`),0,'Credit review does not offer payment or acceptance');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?payment-review&status=awaiting_payment` });
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="addition-payment-review"]')`);attempt++)await wait(20);
    assert.match(await client.evaluate("document.body.textContent"), /equipment payment under review/i);
    assert.equal(await client.evaluate(`document.querySelectorAll('a,button,input').length`),0,'Payment review hides the old URL and all payment or consent controls');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('input[type="checkbox"]')`);attempt++)await wait(20);
    await client.evaluate(`document.querySelector('input[type="checkbox"]').click();[...document.querySelectorAll('button')].find(element=>element.textContent.includes('Accept updated security terms')).click()`);await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/security response was recorded.*check this conversation for the equipment update status/i,'Acceptance alone does not claim the equipment was added');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('input[type="checkbox"]')`);attempt++)await wait(20);
    await client.evaluate(`window.holdAction=true;document.querySelector('input[type="checkbox"]').click();const button=[...document.querySelectorAll('button')].find(element=>element.textContent.includes('Accept updated security terms'));button.click();button.click()`);await wait(50);
    assert.equal(await client.evaluate('window.actionCalls.length'),1,'A double click cannot repeat an in-flight acceptance');
    await client.evaluate(`window.addition={...window.addition,id:'other-addition'};window.mountAddition()`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('input[type="checkbox"]').checked`),false,'Consent does not transfer to a different addition');
    await client.evaluate(`window.finishAction({applied:true})`);await wait(50);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/security response was recorded/i,'An old response does not report success for a different addition');
    await client.evaluate(`document.querySelector('input[type="checkbox"]').click();window.mountAddition('fixture-booking','other-renter')`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('input[type="checkbox"]').checked`),false,'Consent does not transfer across accounts');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('input[type="checkbox"]')`);attempt++)await wait(20);
    await client.evaluate(`document.querySelector('input[type="checkbox"]').click();window.addition={...window.addition,priorDeposit:99,priorSavedCardLimit:199};window.mountAddition()`);await wait(80);
    const consent = await client.evaluate(`({checked:document.querySelector('input[type="checkbox"]')?.checked,enabled:![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Accept updated security terms'))?.disabled})`);
    assert.deepEqual(consent,{checked:false,enabled:false},'Changing either before-value invalidates consent to the displayed security comparison');
    await client.evaluate(`window.holdAction=true;document.querySelector('input[type="checkbox"]').click();[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Accept updated security terms')).click()`);await wait(50);
    await client.evaluate(`window.addition={...window.addition,priorDeposit:101};window.mountAddition()`);await wait(50);
    await client.evaluate(`window.finishAction({applied:true})`);await wait(50);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/security response was recorded/i,'A delayed response for earlier terms cannot confirm the revised security comparison');
    assert.equal(await client.evaluate(`document.querySelector('input[type="checkbox"]').checked`),false);

    console.log("PASS rental addition card: real listing photo, itemized amount, payment blocked until required terms are accepted, credit review, 44px payment action, and mobile/desktop fit; synthetic renter quote only.");
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    server.close();
    await wait(100);
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
