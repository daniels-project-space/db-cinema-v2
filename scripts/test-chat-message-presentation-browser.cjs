const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const postcss = require("postcss");
const root = path.resolve(__dirname, "..");
const testHelpers = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", testHelpers.slice(0, testHelpers.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const rentalConversation = fs.readFileSync(path.join(root, "src/components/rentals/RentalConversation.tsx"), "utf8");
assert.match(rentalConversation, /resolveRentalChatLink\(rawUrl, suppliedLabel, \{ allowAdminNavigation \}\)/,
  "Renter rental, general support and admin chat use the shared formatted-message renderer");
assert.match(rentalConversation, /allowAdminNavigation=\{admin && m\.sender === "owner"\}/,
  "Only staff-authored messages in the admin role may expose first-party admin navigation");
assert.match(rentalConversation, /suppressInternalRouteDiagnostics = true/,
  "All rendered rental chat copy hides internal route diagnostics while structured message metadata remains available to the chat components");
assert.match(rentalConversation, /suppressActionUrls=\{m\.meta\?\.kind === "paylink" && paymentUrl \? \[paymentUrl\] : (?:checkoutKitCard \? \[checkoutKitCard\] : )?undefined\}/,
  "A structured paylink message suppresses its exact duplicate URL in the prose while retaining other links");

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-chat-message-presentation-"));
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { ChatBubble, Stream, trimPartialLink } from './src/components/chat/ChatKit';
    import { FormattedChatMessage } from './src/components/chat/FormattedChatMessage';
    import { resolveRentalChatLink } from './src/lib/chatLinks';
    const oversizedLabel = "Open this very detailed payment button " .repeat(4).trim();
    const message = "**Kit total: £1,240.00**\\nDelivery is £18.50.\\n\\nKit:\\n- Sony FX3 body — £950.00\\n- Sony 24–70mm f/2.8 — £290.00\\n\\nMy email is renter@example.net.\\nContact email: dbcinemarentals@gmail.com.\\n\\n[Open contact form](https://dbcinemarentals.com/contact) or [contact the team](https://www.dbcinemarentals.com/contact/?source=chat)\\n[Continue verification](https://verify.didit.me/session/abc)\\n[Email the team](mailto:dbcinemarentals@gmail.com)\\n[" + oversizedLabel + "](https://checkout.stripe.com/c/pay/cs_test_presentation)\\nCustomer-provided path: /admin\\nCustomer-provided endpoint: /api/chat\\n[Admin route](https://dbcinemarentals.com/admin)\\n[API route](/api/chat)\\n[Other site](https://malicious.example/a-long-path-that-must-wrap-without-widening-the-chat)\\nhttps://malicious.example/a-very-long-raw-path-that-must-wrap-without-widening-the-conversation";
    const customerMessage = "Can you check this kit?\\n\\nCustomer-provided path: /admin\\n- Sony FX3 — £54\\n- Lens f/2.8\\n\\nhttps://malicious.example/my-rental";
    const routeDiagnostics = [
      "Customer-provided path: Link unavailable",
      "Customer-provided endpoint: Link unavailable",
      "Admin route - unavailable",
      "API route: Link unavailable",
      "Other site · unavailable",
      "Link unavailable",
      "- **Customer-provided path:** /admin",
      "1. " + String.fromCharCode(96) + "Customer-provided endpoint" + String.fromCharCode(96) + ": /api/chat",
      "> **Admin route** — unavailable",
      "- [API route](https://dbcinemarentals.com/api/chat)",
      "- **Other site · unavailable**",
      "- Link unavailable",
    ].join(String.fromCharCode(10));
    const staffMessage = "[Open staff workspace](/admin/customers)\\n[Open API endpoint](/api/chat)";
    const numberedMessage = "3. Check the camera\\n5. Return the lens";
    const nestedQuote = [
      '1. Camera package', '', '   - Sony FX3 body — £54', '   - [View equipment](/gear/sony-fx3)',
      '   - [Untrusted link](https://malicious.example/pickup)',
      '2. Lens package', '\\t1. Sony 24–70mm — £29', '\\t2. [View lens](/gear/sony-24-70)',
    ].join(String.fromCharCode(10));
    const destinationMessage = "https://dbcinemarentals.com/gear/sony-fx3\\nhttps://dbcinemarentals.com/legal/delivery-disclaimer";
    const paymentDedupeMessage = "[Open secure payment](https://checkout.stripe.com/c/pay/cs_test_presentation)\\n[Pay securely](https://checkout.stripe.com/c/pay/cs_test_presentation)\\n[View equipment](/gear/sony-fx3)\\n[Read delivery terms](/legal/delivery-disclaimer)\\nhttps://dbcinemarentals.com/cart/quote/example\\nhttps://dbcinemarentals.com/checkout";
    const structuredPaymentMessage = "Complete payment with [Open secure payment](https://checkout.stripe.com/c/pay/cs_test_presentation).\\n[View equipment](/gear/sony-fx3)\\n[Read delivery terms](/legal/delivery-disclaimer)";
    const hostedPaymentMessage = "[Open secure payment](https://checkout.stripe.com/g/pay/cs_test_presentation-second)\\n[Open basket](/cart)\\n[Read delivery terms](/legal/delivery-disclaimer)";
    function RentalMessage({ sender }) {
      return <article className='sample-card' data-testid={sender + '-message'}><header>{sender === 'admin' ? 'DB Cinema team' : 'Renter'}</header><div className='message-copy'><FormattedChatMessage text={message} resolveLink={(rawUrl, label) => resolveRentalChatLink(rawUrl, label)} tone='rental' suppressInternalRouteDiagnostics/></div></article>;
    }
    function App() {
      return <main className='presentation-fixture'><h1>Chat message presentation</h1><section className='sample-card' data-testid='stream-bracket'><header>Streamed answer</header><Stream text={'Your kit includes [2 cameras] and a lens.'} speed={100}/></section><section className='sample-card' data-testid='gaffer-message'><header>Gaffer</header><ChatBubble role='assistant' text={message}/></section><section className='sample-card' data-testid='gaffer-user-message'><header>Customer</header><ChatBubble role='user' text={customerMessage}/></section><RentalMessage sender='renter'/><RentalMessage sender='admin'/><article className='sample-card' data-testid='destinations'><div className='message-copy'><FormattedChatMessage text={destinationMessage} resolveLink={(rawUrl, label) => resolveRentalChatLink(rawUrl, label)} tone='rental'/></div></article><article className='sample-card' data-testid='numbered-list'><header>Numbered steps</header><div className='message-copy'><FormattedChatMessage text={numberedMessage} tone='rental'/></div></article><article className='sample-card' data-testid='duplicate-email'><div className='message-copy'><FormattedChatMessage text={'Email dbcinemarentals@gmail.com.\\nFor help, contact dbcinemarentals@gmail.com.'} resolveLink={(rawUrl, label) => resolveRentalChatLink(rawUrl, label)} tone='rental'/></div></article><article className='sample-card' data-testid='parenthesized-links'><div className='message-copy'><FormattedChatMessage text={'Verify (https://verify.didit.me/session/abc). More details: https://dbcinemarentals.com/gear/lens(test).'} resolveLink={(rawUrl, label) => resolveRentalChatLink(rawUrl, label)} tone='rental'/></div></article><article className='sample-card' data-testid='admin-staff-route' style={{display:'none'}}><header>DB Cinema team · staff-authored</header><div className='message-copy'><FormattedChatMessage text={staffMessage} resolveLink={(rawUrl, label) => resolveRentalChatLink(rawUrl, label, {allowAdminNavigation: true})} tone='rental'/></div></article></main>;
    }
    const comparison = ['| Item | Daily price |', '| --- | ---: |', '| Sony FX3 | £48.00 |', '| [View lens](/gear/sony-24-70) | £29.00 |', '| Case ' + String.fromCharCode(92) + '| padding | £5.00 |'].join(String.fromCharCode(10));
    createRoot(document.getElementById('table-probe')).render(<><div data-testid="table-narrow" style={{width: 'min(320px, 100%)'}}><FormattedChatMessage text={comparison} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)}/></div><div data-testid="table-wide" style={{width: 'min(650px, 100%)'}}><FormattedChatMessage text={comparison} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)}/></div></>);
    const tick = String.fromCharCode(96);
    createRoot(document.getElementById('code-probe')).render(<FormattedChatMessage text={'Use ' + tick + '/admin' + tick + ' or ' + tick + 'https://malicious.example/path' + tick + ' for an example. [View equipment](/gear/sony-fx3)'} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)}/>);
    window.testTrimPartialLink = trimPartialLink;
    createRoot(document.getElementById('root')).render(<App/>);
    createRoot(document.getElementById('link-probe')).render(<><div data-testid='gaffer-double-slash'><ChatBubble role='assistant' text={'[Open page](https://dbcinemarentals.com//evil.example/path)'}/></div><div data-testid='rental-double-slash'><FormattedChatMessage text={'[Open page](https://dbcinemarentals.com//evil.example/path)'} resolveLink={(raw, label)=>resolveRentalChatLink(raw,label)}/></div></>);
    createRoot(document.getElementById('terms-probe')).render(<>
      <article className='sample-card' data-testid='quote-with-intro'><FormattedChatMessage tone='gaffer' text={'Here is your estimate.\\n**Rental total: £1,240.00**\\nDelivery is £18.50.\\n### Kit\\n- Sony FX3 body — £950.00\\n- Sony 24–70mm f/2.8 — £290.00'}/></article>
      <article className='sample-card' data-testid='delivery-terms-prose'><header>Delivery terms</header><div className='message-copy'><FormattedChatMessage text={'Please read the [delivery terms](/legal/delivery-disclaimer) before accepting.'} resolveLink={(raw, label)=>resolveRentalChatLink(raw,label)}/></div></article>
      <article className='sample-card' data-testid='unsafe-inline-label'><header>Unavailable destination</header><div className='message-copy'><FormattedChatMessage text={'Read the [supplier page](https://malicious.example/private) before continuing.'} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)} suppressInternalRouteDiagnostics/></div></article>
      <section className='sample-card' data-testid='gaffer-list-actions'><ChatBubble role='assistant' text={['1. Read the [delivery terms](/legal/delivery-disclaimer) before continuing.', '2. [Continue verification](https://verify.didit.me/session/chat-listed)'].join(String.fromCharCode(10))}/></section>
    </>);
    createRoot(document.getElementById('nested-probe')).render(<>
      <article className='sample-card' data-testid='nested-quote-gaffer'><header>Gaffer widget</header><ChatBubble role='assistant' text={nestedQuote}/></article>
      <article className='sample-card' data-testid='nested-quote-renter'><header>Renter Messages</header><div className='message-copy'><FormattedChatMessage text={nestedQuote} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)}/></div></article>
      <article className='sample-card' data-testid='nested-quote-owner'><header>Admin Messages</header><div className='message-copy'><FormattedChatMessage text={nestedQuote} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label,{allowAdminNavigation:true})}/></div></article>
      <article data-testid='payment-dedupe-probe' style={{display:'none'}}><FormattedChatMessage text={paymentDedupeMessage} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)} tone='gaffer'/></article>
      <article data-testid='structured-payment-dedupe-probe' style={{display:'none'}}><FormattedChatMessage text={structuredPaymentMessage} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)} tone='rental' suppressActionUrls={['https://checkout.stripe.com/c/pay/cs_test_presentation']}/></article>
      <article data-testid='bare-structured-payment-probe' style={{display:'none'}}><FormattedChatMessage text={'Pay at https://checkout.stripe.com/c/pay/cs_test_presentation, then reply.'} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)} tone='rental' suppressActionUrls={['https://checkout.stripe.com/c/pay/cs_test_presentation']}/></article>
      <article data-testid='code-payment-example-probe' style={{display:'none'}}><FormattedChatMessage text={'Example: ' + tick + 'https://checkout.stripe.com/c/pay/cs_test_presentation' + tick + '\\n[Open basket](/cart)'} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)} tone='rental'/></article>
      <article data-testid='actual-payment-and-code-probe' style={{display:'none'}}><FormattedChatMessage text={'Example: ' + tick + 'https://checkout.stripe.com/c/pay/cs_test_presentation' + tick + '\\n[Open secure payment](https://checkout.stripe.com/c/pay/cs_test_presentation)\\n[Open basket](/cart)'} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)} tone='rental'/></article>
      <article className='sample-card' data-testid='hosted-payment-probe'><ChatBubble role='assistant' text={hostedPaymentMessage}/></article>
      <article className='sample-card' data-testid='public-route-recovery'><header>Renter recovery</header><div className='message-copy'><FormattedChatMessage text={routeDiagnostics} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)} tone='rental'/></div></article>
      <article className='sample-card' data-testid='rejected-link-recovery'><header>Chat link recovery</header><div className='message-copy'><FormattedChatMessage text={'[View the kit](https://malicious.example/kit) or [Check availability](https://malicious.example/availability)'} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label)}/></div></article>
      <article className='sample-card' data-testid='admin-route-diagnostics'><header>Authorized admin diagnostics</header><div className='message-copy'><FormattedChatMessage text={routeDiagnostics} resolveLink={(raw,label)=>resolveRentalChatLink(raw,label,{allowAdminNavigation:true})} tone='rental' suppressInternalRouteDiagnostics={false}/></div></article>
    </>);
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" },
    outfile: path.join(directory, "fixture.js"),
    bundle: true,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  });
  const css = (await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css;
  let contactNavigations = 0;
  const server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") { response.setHeader("content-type", "application/javascript"); return response.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
    if (request.url === "/fixture.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
    if (request.url === "/site-fonts.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css"))); }
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(root, "public", request.url))); }
    if (request.url === "/contact") contactNavigations++;
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>DB Cinema message formatting</title><link rel="stylesheet" href="/fixture.css"><link rel="stylesheet" href="/site-fonts.css"><style>
      :root{--font-inter:Inter,sans-serif}body{margin:0;background:#101111;color:#f4efe8;font:14px/1.55 Inter,sans-serif}
      .presentation-fixture{display:grid;gap:14px;width:min(100%,1000px);margin:0 auto;padding:16px;box-sizing:border-box}
      .presentation-fixture h1{margin:0 0 4px;font:600 18px Georgia,serif;color:#e5c69f}
      .sample-card{min-width:0;padding:14px;border:1px solid #ffffff20;border-radius:16px;background:linear-gradient(145deg,#202221,#141515);box-shadow:0 12px 28px #0004}
      .sample-card>header{margin:0 0 9px;color:#dbbb94;font-size:11px;font-weight:650;letter-spacing:.08em;text-transform:uppercase}
      .message-copy{min-width:0;max-width:100%;overflow-wrap:anywhere;border:1px solid #ffffff17;border-radius:15px;background:#242626;padding:12px}
      .msg-left{min-width:0}.msg-left>div:last-child{min-width:0}
      @media(max-width:600px){.presentation-fixture{padding:10px;gap:10px}.sample-card{padding:10px;border-radius:14px}.message-copy{padding:10px}}
    </style><div id="root"></div><div id="table-probe" style="width:100%;margin:16px auto"></div><div id="code-probe"></div><div id="terms-probe" style="max-width:500px;margin:16px auto"></div><div id="nested-probe" class="presentation-fixture"></div><div id="link-probe" hidden></div><script src="/fixture.js"></script>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let client;
  let browser;
  try {
    if (!process.env.DBC_CDP_URL) {
      const profile = path.join(directory, "chrome");
      browser = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
      const portFile = path.join(profile, "DevToolsActivePort");
      for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await wait(100);
      if (!fs.existsSync(portFile)) throw Error("Temporary Chrome did not start");
      process.env.DBC_CDP_URL = `http://127.0.0.1:${global.__dbcLaunch0.port}`;
    }
    client = await connect("about:blank");
    await client.cmd("Page.enable");
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const device of [
      { name: "mobile-320", width: 320, height: 844, mobile: true },
      { name: "mobile-390", width: 390, height: 844, mobile: true },
      { name: "tablet-768", width: 768, height: 900, mobile: true },
      { name: "desktop-1280", width: 1280, height: 900, mobile: false },
      { name: "desktop-1440", width: 1440, height: 960, mobile: false },
    ]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { ...device, deviceScaleFactor: 1 });
      await client.cmd("Page.navigate", { url: origin });
      for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=gaffer-message] .msg-left')"); attempt++) await wait(50);
      await wait(150);
      const nestedReports = await client.evaluate(`(async()=>{
        await document.fonts.load('14px Inter');
        return ['gaffer','renter','owner'].map(surface=>{
          const box=document.querySelector('[data-testid="nested-quote-'+surface+'"]');
          const list=box.querySelector('ol');
          const steps=[...list.querySelectorAll(':scope > li')].map(step=>{
            const nested=step.querySelector(':scope > :is(ul,ol)');
            return {number:step.value,kind:nested?.tagName??null,details:[...(nested?.children??[])].map(child=>child.textContent.trim())};
          });
          return {surface,steps,font:getComputedStyle(box).fontFamily,title:document.title,
            interLoaded:[...document.fonts].some(font=>font.family==='Inter'&&font.status==='loaded'),
            links:[...box.querySelectorAll('li a')].map(link=>({path:new URL(link.href).pathname,height:link.getBoundingClientRect().height})),
            overflow:box.scrollWidth>box.clientWidth};
        });
      })()`);
      for (const report of nestedReports) {
        assert.deepEqual(report.steps,[
          {number:1,kind:'UL',details:['Sony FX3 body — £54','View equipment']},
          {number:2,kind:'OL',details:['Sony 24–70mm — £29','View lens']},
        ], `${report.surface} keeps nested prices and actions with their numbered package at ${device.name}`);
        assert(!report.steps.flatMap(step=>step.details).some(text=>/\b(?:unavailable|link unavailable)\b/i.test(text)), `${report.surface} suppresses rejected-link diagnostics inside nested lists at ${device.name}`);
        assert.deepEqual(report.links.map(link=>link.path),['/gear/sony-fx3','/gear/sony-24-70']);
        assert(!report.links.some(link=>new URL(link.href, origin).hostname==='malicious.example'), `${report.surface} explains rejected external links without exposing them as clickable actions at ${device.name}`);
        assert(report.links.every(link=>link.height>=44)&&!report.overflow&&report.interLoaded&&report.font.includes('Inter')&&report.title==='DB Cinema message formatting',JSON.stringify(report));
      }
      if (process.env.DBC_NESTED_CHAT_EVIDENCE) {
        await client.evaluate(`document.querySelector('[data-testid="nested-quote-gaffer"]').scrollIntoView({block:'start',behavior:'instant'})`);
        const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(path.join(process.env.DBC_NESTED_CHAT_EVIDENCE,`dbc-18-nested-chat-${device.width}.png`),Buffer.from(screenshot.data,'base64'));
      }
      const terms = await client.evaluate(`(()=>{const box=document.querySelector('[data-testid="delivery-terms-prose"]');const link=box.querySelector('a');return {text:box.innerText,label:link?.innerText,href:link?.getAttribute('href'),display:link&&getComputedStyle(link).display,decoration:link&&getComputedStyle(link).textDecorationLine,overflow:box.scrollWidth>box.clientWidth}})()`);
      assert.equal(terms.label, 'delivery terms', `Delivery terms retain their natural inline label at ${device.name}`);
      assert.equal(new URL(terms.href, origin).pathname, '/legal/delivery-disclaimer', `Delivery terms open the full policy at ${device.name}`);
      assert.equal(terms.display, 'inline', `Embedded terms do not interrupt the sentence with a button at ${device.name}`);
      assert(terms.decoration.includes('underline') && !terms.overflow, `Terms are visibly linked without overflow at ${device.name}`);
      const unsafeInline = await client.evaluate(`(()=>{const box=document.querySelector('[data-testid="unsafe-inline-label"]'),copy=box.querySelector('.message-copy');return {text:copy.innerText,links:copy.querySelectorAll('a').length,scroll:copy.scrollWidth,client:copy.clientWidth}})()`);
      assert(unsafeInline.text.includes('supplier page') && !/unavailable|malicious\.example/i.test(unsafeInline.text) && unsafeInline.links === 0 && unsafeInline.scroll <= unsafeInline.client + 1, `Rejected inline links keep their human label without diagnostics or an unsafe action at ${device.name}: ${JSON.stringify(unsafeInline)}`);
      const routeRecovery = await client.evaluate(`(()=>{const box=document.querySelector('[data-testid="public-route-recovery"]'),copy=box.querySelector('.message-copy'),action=copy.querySelector('a');return {text:copy.innerText,href:action?.getAttribute('href'),label:action?.getAttribute('aria-label'),height:action?.getBoundingClientRect().height,scroll:copy.scrollWidth,client:copy.clientWidth}})()`);
      assert.match(routeRecovery.text, /I couldn’t open that link\. Tell me what you need here/);
      assert(!/Customer-provided|Admin route|API route|Other site|Link unavailable/i.test(routeRecovery.text), `Renter recovery hides internal route diagnostics at ${device.name}: ${JSON.stringify(routeRecovery)}`);
      assert.equal(routeRecovery.href, '/contact');
      assert.equal(routeRecovery.label, 'Open contact form');
      assert(routeRecovery.height >= 44 && routeRecovery.scroll <= routeRecovery.client + 1, `Renter recovery action stays usable without overflow at ${device.name}: ${JSON.stringify(routeRecovery)}`);
      const rejectedLink = await client.evaluate(`(() => {
        const copy = document.querySelector('[data-testid="rejected-link-recovery"] .message-copy');
        return { recovery: !!copy.querySelector('[data-testid="chat-link-recovery"]'), hrefs: [...copy.querySelectorAll('a')].map(link => link.getAttribute('href')) };
      })()`);
      assert.deepEqual(rejectedLink, { recovery: true, hrefs: ['/contact'] }, `Rejected action-only messages offer recovery instead of an empty bubble at ${device.name}`);
      const adminDiagnostics = await client.evaluate(`document.querySelector('[data-testid="admin-route-diagnostics"] .message-copy').innerText`);
      assert(adminDiagnostics.includes('Customer-provided path: Link unavailable') && adminDiagnostics.includes('API route: Link unavailable'), `Authorized admin view retains diagnostics for investigation at ${device.name}: ${adminDiagnostics}`);
      if ([320, 390, 1280].includes(device.width)) {
        await client.evaluate(`document.querySelector('[data-testid="public-route-recovery"]').scrollIntoView({block:'center',behavior:'instant'})`);
        const recoveryScreenshot = await client.cmd('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(`/tmp/dbc-chat-route-recovery-${device.width}.png`, Buffer.from(recoveryScreenshot.data, 'base64'));
      }
      const gafferList = await client.evaluate(`(()=>{
        const links=[...document.querySelectorAll('[data-testid="gaffer-list-actions"] ol li a')];
        return links.map(link=>({label:link.innerText,display:getComputedStyle(link).display,height:link.getBoundingClientRect().height}));
      })()`);
      assert.deepEqual(gafferList.map(({label,display})=>({label,display})), [
        {label:"delivery terms",display:"inline"},
        {label:"Continue verification",display:"inline-flex"},
      ], `Gaffer's prose and action-only list steps get the same presentation as rental chat at ${device.name}`);
      assert(gafferList[1].height >= 44, `Gaffer's listed verification action is touch-sized at ${device.name}`);
      await client.evaluate(`document.querySelector('[data-testid="delivery-terms-prose"]').scrollIntoView({block:'center',behavior:'instant'})`);
      const termsScreenshot = await client.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-chat-delivery-terms-${device.name}.png`, Buffer.from(termsScreenshot.data, 'base64'));
      for (const surface of ['gaffer-double-slash', 'rental-double-slash']) {
        const target = await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="${surface}"] a');return link&&{href:link.getAttribute('href'),host:new URL(link.href).hostname}})()`);
        assert(target && target.host === 'dbcinemarentals.com' && !target.href.startsWith('//'), `${surface} never turns a same-origin double-slash path into external navigation: ${JSON.stringify(target)}`);
      }
      const code = await client.evaluate(`(()=>{const box=document.querySelector('#code-probe');return {code:[...box.querySelectorAll('code')].map(el=>el.textContent),links:[...box.querySelectorAll('a')].map(a=>new URL(a.href).pathname)}})()`);
      assert.deepEqual(code, {code:['/admin','https://malicious.example/path'],links:['/gear/sony-fx3']}, `Inline code remains literal at ${device.name}`);
      const comparison = await client.evaluate(`[...document.querySelectorAll('[data-testid^="table-"]')].map(box=>({rows:box.querySelectorAll('tbody tr').length,headers:box.querySelectorAll('th[scope="col"]').length,labels:[...box.querySelectorAll('.chat-comparison-label')].map(el=>getComputedStyle(el).display),cells:[...box.querySelectorAll('td')].map(el=>getComputedStyle(el).display),text:box.innerText,links:[...box.querySelectorAll('a')].map(a=>new URL(a.href).pathname),overflow:box.scrollWidth>box.clientWidth+1}))`);
      assert.equal(comparison.length,2);
      for(const report of comparison) {
        assert.equal(report.rows,3); assert.equal(report.headers,2);
        assert(report.text.includes('£48.00') && report.text.includes('Case | padding'));
        assert.deepEqual(report.links,['/gear/sony-24-70']); assert(!report.overflow);
      }
      assert(comparison[0].cells.every(display=>display==='block') && comparison[0].labels.every(display=>display==='block'), JSON.stringify(comparison[0]));
      if (device.width >= 768) assert(comparison[1].cells.every(display=>display==='table-cell') && comparison[1].labels.every(display=>display==='none'), JSON.stringify(comparison[1]));
      if (process.env.DBC_CHAT_TABLE_EVIDENCE && [390, 1280].includes(device.width)) {
        await client.evaluate(`document.querySelector('[data-testid="table-${device.width === 390 ? "narrow" : "wide"}"]').scrollIntoView({block:'start',behavior:'instant'})`);
        const screenshot = await client.cmd("Page.captureScreenshot", {format:"png"});
        fs.writeFileSync(`${process.env.DBC_CHAT_TABLE_EVIDENCE}/dbc-chat-comparison-${device.width}.png`, Buffer.from(screenshot.data,"base64"));
      }
      const streamedAnswer = await client.evaluate(`document.querySelector('[data-testid="stream-bracket"]').innerText`);
      assert(streamedAnswer.includes('Your kit includes [2 cameras] and a lens.'), `A completed streamed answer retains bracketed text at ${device.name}: ${streamedAnswer}`);
      const partialAnswers = await client.evaluate(`['Your kit includes [2 cameras] and a', 'Open [verification](https://verify.didit.me/sess', 'Open [verification](https://verify.didit.me/session)', 'Your kit includes [2 cam'].map(window.testTrimPartialLink)`);
      assert.deepEqual(partialAnswers, ['Your kit includes [2 cameras] and a', 'Open ', 'Open [verification](https://verify.didit.me/session)', 'Your kit includes '], `Plain bracketed text keeps streaming while incomplete links stay hidden at ${device.name}`);
      const destinationActions = await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="destinations"] a'), link => ({ label: link.innerText.trim(), href: new URL(link.href).pathname }))`);
      const actionGlyphs = await client.evaluate(`[...document.querySelectorAll('[data-testid="destinations"] a [data-chat-action-glyph], [data-testid="gaffer-message"] a [data-chat-action-glyph]')].map(glyph => glyph.dataset.chatActionGlyph)`);
      assert.deepEqual(actionGlyphs, ["message", "verify", "payment", "gear", "terms"], `${device.name} distinguishes gear, delivery terms, contact, verification and payment actions`);
      assert.deepEqual(destinationActions, [
        {label: 'View equipment', href: '/gear/sony-fx3'},
        {label: 'Read delivery terms', href: '/legal/delivery-disclaimer'},
      ], `Distinct equipment and delivery-terms actions remain visible without repeating the payment action at ${device.name}`);
      const dedupedPaymentActions = await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="payment-dedupe-probe"] a'), link => ({label:link.innerText.trim(), href:new URL(link.href).pathname}))`);
      assert.deepEqual(dedupedPaymentActions, [
        {label: 'Open secure payment', href: '/c/pay/cs_test_presentation'},
        {label: 'View equipment', href: '/gear/sony-fx3'},
        {label: 'Read delivery terms', href: '/legal/delivery-disclaimer'},
      ], `A payment action is rendered only once when the same payment URL is repeated, while distinct actions remain available at ${device.name}`);
      const structuredPaymentActions = await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="structured-payment-dedupe-probe"] a'), link => ({label:link.innerText.trim(), href:new URL(link.href).pathname}))`);
      assert.deepEqual(structuredPaymentActions, [
        {label: 'View equipment', href: '/gear/sony-fx3'},
        {label: 'Read delivery terms', href: '/legal/delivery-disclaimer'},
      ], `A structured payment button owns its duplicate link; equipment and terms remain separately actionable at ${device.name}`);
      const bareStructured = await client.evaluate(`(()=>{const node=document.querySelector('[data-testid="bare-structured-payment-probe"]');return {text:node.textContent,links:node.querySelectorAll('a').length}})()`);
      assert.match(bareStructured.text, /Pay at Open secure payment, then reply\./, `Bare duplicate payment remains readable at ${device.name}`);
      assert.equal(bareStructured.links, 0, 'The separate structured button remains the only payment action');
      const codeExampleActions = await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="code-payment-example-probe"] a'), link => new URL(link.href).pathname)`);
      assert.deepEqual(codeExampleActions, ['/cart'], 'A payment URL shown as code must not hide the usable basket action');
      const actualPaymentActions = await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="actual-payment-and-code-probe"] a'), link => new URL(link.href).pathname)`);
      assert.deepEqual(actualPaymentActions, ['/c/pay/cs_test_presentation'], 'A real payment action still suppresses the generic basket action');
      const hostedPayment = await client.evaluate(`[...document.querySelectorAll('[data-testid="hosted-payment-probe"] a')].map(link => ({
        path: new URL(link.href).pathname, background: getComputedStyle(link).backgroundImage,
      }))`);
      assert.deepEqual(hostedPayment.map(link => link.path), ['/g/pay/cs_test_presentation-second', '/legal/delivery-disclaimer'],
        `Hosted Stripe payment hides duplicate checkout actions and keeps delivery terms at ${device.name}`);
      assert.notEqual(hostedPayment[0].background, hostedPayment[1].background, 'Hosted Stripe payment gets the primary button treatment');
      if (device.width === 320 || device.width === 1280) {
        await client.evaluate(`document.querySelector('[data-testid="hosted-payment-probe"]').scrollIntoView({block:'center',behavior:'instant'})`);
        const hostedScreenshot = await client.cmd('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(`/tmp/dbc-chat-hosted-payment-${device.width}.png`, Buffer.from(hostedScreenshot.data, 'base64'));
      }
      if (device.width === 320 || device.width === 390) {
        await client.evaluate(`document.querySelector('[data-testid="destinations"]').scrollIntoView({block:'start',behavior:'instant'})`);
        const paymentActionsScreenshot = await client.cmd('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(`/tmp/dbc-chat-payment-action-dedupe-${device.width}.png`, Buffer.from(paymentActionsScreenshot.data, 'base64'));
      }
      const layout = await client.evaluate(`(()=>{
        const boxes=[...document.querySelectorAll('[data-testid$="-message"]')];
        const results=boxes.map(box=>{const copy=box.querySelector('.message-copy,.msg-left>div:last-child>div:last-child,.msg-right>div');const rect=copy?.getBoundingClientRect();const links=[...(copy?.querySelectorAll('a')??[])].map(a=>{const raw=a.getAttribute('href');const url=new URL(raw,location.origin);return{href:raw,host:url.hostname,path:url.pathname,text:a.textContent.trim(),ariaLabel:a.getAttribute('aria-label'),target:a.target,rel:a.rel,rect:a.getBoundingClientRect().toJSON(),display:getComputedStyle(a).display}});return{surface:box.dataset.testid,copyWidth:rect?.width,copyRight:rect?.right,copyScroll:copy?.scrollWidth,copyClient:copy?.clientWidth,anchors:links,lists:copy?.querySelectorAll('ul').length,listItems:[...(copy?.querySelectorAll('li')??[])].map(item=>item.innerText.trim()),paragraphs:copy?.querySelectorAll('p')?.length,text:copy?.innerText??''}});
        return{viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,surfaces:results};
      })()`);
      if (process.env.DBC_CHAT_LAYOUT_DEBUG === "1") console.log(JSON.stringify(layout, null, 2));
      const gafferBody = layout.surfaces.find(surface => surface.surface === "gaffer-message")?.text ?? "";
      assert(!/Customer-provided (?:path|endpoint)|\bAdmin route\b|\bAPI route\b/i.test(gafferBody),
        `Gaffer never exposes internal route diagnostics in renter-facing chat at ${device.name}: ${gafferBody}`);
      assert(!/\bLink unavailable\b|\bOther site\s*·\s*unavailable\b/i.test(gafferBody),
        `Blocked links leave no debug-like placeholder in Gaffer's message at ${device.name}: ${gafferBody}`);
      const contrast = await client.evaluate(`(()=>{const action=document.querySelector('[data-testid="gaffer-message"] a[href="https://verify.didit.me/session/abc"]');const style=getComputedStyle(action),colors=[...style.backgroundImage.matchAll(/rgb\\((\\d+),\\s*(\\d+),\\s*(\\d+)\\)/g)].map(match=>match.slice(1).map(Number));const fg=style.color.match(/\\d+/g).slice(0,3).map(Number);const lum=rgb=>rgb.map(value=>{value/=255;return value<=.04045?value/12.92:((value+.055)/1.055)**2.4}).reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);return {colors,ratios:colors.map(background=>{const a=lum(background),b=lum(fg);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)})}})()`);
      assert(contrast.ratios.length >= 2 && contrast.ratios.every(ratio => ratio >= 4.5), `The verification action text meets 4.5:1 contrast across both gradient stops at ${device.name}: ${JSON.stringify(contrast)}`);
      assert(layout.documentWidth <= device.width + 1, `The whole page has no horizontal overflow at ${device.name}: ${JSON.stringify(layout)}`);
      for (const surface of layout.surfaces) {
        assert(surface.copyWidth <= device.width && surface.copyRight <= device.width + 1, `${surface.surface} copy stays inside ${device.name}: ${JSON.stringify(surface)}`);
        assert(surface.copyScroll <= surface.copyClient + 1, `${surface.surface} has no horizontal text overflow at ${device.name}: ${JSON.stringify(surface)}`);
        if (surface.surface === "gaffer-user-message") {
          assert.equal(surface.anchors.length, 0, `Customer-supplied links stay plain text in Gaffer's widget at ${device.name}`);
          assert.equal(surface.lists, 1, `Customer messages use semantic lists in Gaffer's widget at ${device.name}`);
          assert(surface.text.includes("Customer-provided path: /admin"), `Customer-authored route text stays intact in Gaffer's widget at ${device.name}`);
          assert.deepEqual(surface.listItems, ["Sony FX3 — £54", "Lens f/2.8"], `Customer list formatting preserves item text at ${device.name}`);
          assert(surface.text.includes("https://malicious.example/my-rental"), `Customer-supplied URLs stay readable but non-clickable at ${device.name}`);
          continue;
        }
        assert.equal(surface.anchors.filter((anchor) => anchor.path === "/contact" && (anchor.href.startsWith("/") || anchor.host.replace(/^www\./, "") === "dbcinemarentals.com")).length, 1, `${surface.surface} collapses URL aliases into one contact action at ${device.name}: ${JSON.stringify(surface.anchors)}`);
        assert(surface.anchors.some((anchor) => anchor.path === "/contact" && anchor.ariaLabel === "Open contact form" && !anchor.target), `${surface.surface} labels the first-party contact CTA accurately and keeps it in the current tab at ${device.name}`);
        assert(surface.anchors.some((anchor) => anchor.path === "/contact" && anchor.display === "inline-flex" && anchor.rect.height >= 44), `${surface.surface} presents duplicate contact alternatives as one accessible action at ${device.name}`);
        assert(surface.anchors.some((anchor) => anchor.href === "https://verify.didit.me/session/abc" && anchor.target === "_blank" && /noopener/.test(anchor.rel)), `${surface.surface} keeps the approved Didit action secure at ${device.name}`);
        assert(surface.anchors.some((anchor) => anchor.href === "mailto:info@dbcinemarentals.com"), `${surface.surface} keeps the approved email action usable at ${device.name}`);
        assert.equal(surface.anchors.filter((anchor) => anchor.href === "mailto:info@dbcinemarentals.com").length, 1, `${surface.surface} converts the bare business email into one de-duplicated email action at ${device.name}`);
        assert(surface.anchors.some((anchor) => anchor.href === "mailto:info@dbcinemarentals.com" && anchor.text === "Email the team" && anchor.ariaLabel === "Email the team"), `${surface.surface} gives the bare business email a readable, accessible action label at ${device.name}`);
        assert(surface.anchors.some((anchor) => anchor.href === "mailto:info@dbcinemarentals.com" && anchor.display === "inline"), `${surface.surface} keeps email links compact inside prose instead of inserting a tall inline button at ${device.name}`);
        assert(surface.anchors.every((anchor) => anchor.ariaLabel), `${surface.surface} gives every active CTA an accessible name at ${device.name}`);
        for (const anchor of surface.anchors.filter((item) => item.target === "_blank")) {
          assert.equal(anchor.ariaLabel, `${anchor.text} (opens in a new tab)`, `${surface.surface} announces the visible action and its new-tab behavior at ${device.name}`);
        }
        const paymentAction = surface.anchors.find((anchor) => anchor.host === "checkout.stripe.com");
        assert(paymentAction && paymentAction.text.replace(/↗$/, "").trim() === "Open secure payment", `${surface.surface} gives payment links one concise canonical action label at ${device.name}`);
        assert(surface.anchors.filter((anchor) => anchor.display === "inline-flex").every((anchor) => anchor.text.replace(/↗$/, "").trim().length <= 48), `${surface.surface} keeps action-button labels compact at ${device.name}`);
        assert(!surface.anchors.some((anchor) => /malicious\.example/.test(anchor.href)), `${surface.surface} never activates an unapproved external URL at ${device.name}`);
        assert(!surface.anchors.some((anchor) => anchor.path.startsWith("/admin") || anchor.path.startsWith("/api")), `${surface.surface} never turns customer-supplied private routes into active links at ${device.name}`);
        assert(!surface.text.includes("/admin") && !surface.text.includes("/api"), `${surface.surface} does not display blocked private routes as misleading raw paths at ${device.name}`);
        assert(!/\bLink unavailable\b|\bOther site\s*·\s*unavailable\b/i.test(surface.text), `${surface.surface} never exposes link-validation diagnostics in chat copy at ${device.name}`);
        assert(!surface.text.includes("malicious.example"), `${surface.surface} does not expose raw unapproved hosts at ${device.name}`);
        assert(surface.text.includes("renter@example.net"), `${surface.surface} preserves ordinary email addresses as readable text at ${device.name}`);
        assert.equal(surface.lists, 1, `${surface.surface} uses semantic gear lists at ${device.name}`);
        assert.deepEqual(surface.listItems.map(item => item.replace(/\s+/g, " ")), ["Sony FX3 body — £950.00", "Sony 24–70mm f/2.8 — £290.00"], `${surface.surface} preserves lens aperture text and prices without inserting a false action link at ${device.name}`);
        assert(!surface.anchors.some((anchor) => anchor.path === "/2.8"), `${surface.surface} never treats the lens aperture slash as a link at ${device.name}`);
        assert(surface.text.includes("£1,240.00") && surface.text.includes("£18.50") && surface.text.includes("£950.00") && surface.text.includes("£290.00"), `${surface.surface} preserves exact item and delivery prices at ${device.name}`);
        if (device.mobile) assert(surface.anchors.filter((anchor) => anchor.display === "inline-flex").every((anchor) => anchor.rect.height >= 44), `${surface.surface} link actions retain a 44px touch target at ${device.name}`);
      }
      const quoteFormat = await client.evaluate(`(() => {
        const quote = document.querySelector('[data-testid="gaffer-message"] [data-testid="chat-quote-summary"]');
        const box = quote?.getBoundingClientRect();
        return { total: quote?.querySelector('strong')?.textContent,
          delivery: quote?.querySelector('p:nth-child(2) strong')?.textContent,
          fits: box && box.left >= 0 && box.right <= innerWidth && quote.scrollWidth <= quote.clientWidth + 1,
          renterSummary: !!document.querySelector('[data-testid="renter-message"] [data-testid="chat-quote-summary"]'),
          ordinaryUserSummary: !!document.querySelector('[data-testid="gaffer-user-message"] [data-testid="chat-quote-summary"]') };
      })()`);
      assert.deepEqual(quoteFormat, { total: "£1,240.00", delivery: "£18.50.", fits: true, renterSummary: false, ordinaryUserSummary: false }, `${device.name} uses a contained quote summary only for the formatted Gaffer answer`);
      const introducedQuote = await client.evaluate(`(() => {
        const card = document.querySelector('[data-testid="quote-with-intro"]');
        const quote = card.querySelector('[data-testid="chat-quote-summary"]');
        return { intro: card.querySelector('p')?.textContent,
          amounts: [...quote.querySelectorAll('strong')].map(amount => amount.textContent),
          heading: card.querySelector('h5')?.textContent,
          prices: [...card.querySelectorAll('li strong')].map(amount => amount.textContent.trim()),
          fits: card.scrollWidth <= card.clientWidth + 1 };
      })()`);
      assert.deepEqual(introducedQuote, { intro: "Here is your estimate.", amounts: ["£1,240.00", "£18.50."], heading: "Kit", prices: ["— £950.00", "— £290.00"], fits: true }, `${device.name} preserves quote layout after a short introduction and under a Kit heading`);
      const itemAmounts = await client.evaluate(`(() => {
        const rows = [...document.querySelectorAll('[data-testid="gaffer-message"] .chat-quote-price-row')];
        return rows.map(row => {
          const item = row.firstElementChild.getBoundingClientRect();
          const amount = row.lastElementChild.getBoundingClientRect();
          return {right:Math.round(amount.right), beside:item.right < amount.left, fits:row.scrollWidth <= row.clientWidth + 1};
        });
      })()`);
      assert.equal(itemAmounts.length, 2);
      assert(itemAmounts.every(row => row.beside && row.fits && row.right === itemAmounts[0].right), `${device.name} keeps every quote amount in a readable right column`);
      assert(await client.evaluate(`(() => {
        const answer = document.querySelector('[data-testid="gaffer-message"]');
        const card = answer.querySelector('.chat-quote-card');
        return card?.querySelectorAll('li').length === 2 &&
          !!card.querySelector('[data-testid="chat-quote-summary"]') && !card.querySelector('a');
      })()`), `${device.name} groups the total and gear in one card and leaves actions outside`);
      await client.evaluate(`document.querySelector('[data-testid="quote-with-intro"]').scrollIntoView({block:'start',behavior:'instant'})`);
      const introducedQuoteScreenshot = await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-gaffer-introduced-quote-${device.name}.png`, Buffer.from(introducedQuoteScreenshot.data, "base64"));
      const staffLinks = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid=admin-staff-route] a')].map(a=>({href:a.getAttribute('href'),path:new URL(a.href,location.origin).pathname,text:a.textContent.trim(),ariaLabel:a.getAttribute('aria-label')})))()`);
      const unavailableLabels = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="gaffer-message"] span[aria-label]')].filter(span=>span.innerText.includes('unavailable')).map(span=>({visible:span.innerText,label:span.getAttribute('aria-label')})))()`);
      assert.equal(unavailableLabels.length, 0, `Blocked links do not leave stale unavailable-link placeholders for screen readers at ${device.name}: ${JSON.stringify(unavailableLabels)}`);
      const numberedSteps = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid=numbered-list] ol li')].map(item=>({value:item.value,text:item.innerText})))()`);
      assert.deepEqual(numberedSteps, [{value:3,text:'Check the camera'},{value:5,text:'Return the lens'}], `Ordered instructions retain their original numbering at ${device.name}`);
      const duplicateEmail = await client.evaluate(`(()=>{const box=document.querySelector('[data-testid=duplicate-email]');const anchor=box.querySelector('a');return {text:box.innerText,links:box.querySelectorAll('a').length,href:anchor?.getAttribute('href'),accessibleName:anchor?.getAttribute('aria-label')||anchor?.innerText}})()`);
      assert.equal(duplicateEmail.links, 1, `Repeated email addresses do not create duplicate actions at ${device.name}`);
      assert.equal(duplicateEmail.href,'mailto:info@dbcinemarentals.com',`The first mention remains a real mailto link to the current mailbox at ${device.name}`);
      assert(duplicateEmail.accessibleName?.trim(),`The mail action has an accessible name at ${device.name}`);
      assert(/^Email the team\s*\./.test(duplicateEmail.text), `The email action does not repeat its leading verb at ${device.name}: ${duplicateEmail.text}`);
      assert(duplicateEmail.text.includes('For help, contact info@dbcinemarentals.com.'), `Repeated email addresses remain readable without an awkward repeated action label at ${device.name}: ${duplicateEmail.text}`);
      await client.evaluate(`document.querySelector('[data-testid="duplicate-email"]').scrollIntoView({block:'start',behavior:'instant'})`);
      const duplicateEmailScreenshot = await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-chat-duplicate-email-${device.name}.png`, Buffer.from(duplicateEmailScreenshot.data, "base64"));
      const parenthesized = await client.evaluate(`(()=>{const box=document.querySelector('[data-testid=parenthesized-links]');return {text:box.innerText,hrefs:[...box.querySelectorAll('a')].map(a=>a.getAttribute('href')),display:[...box.querySelectorAll('a')].map(a=>getComputedStyle(a).display),overflow:box.scrollWidth>box.clientWidth}})()`);
      assert(parenthesized.hrefs.includes('https://verify.didit.me/session/abc'), `Parentheses around a verification link do not become part of the session URL at ${device.name}: ${JSON.stringify(parenthesized)}`);
      assert(parenthesized.hrefs.includes('https://dbcinemarentals.com/gear/lens(test)'), `Balanced parentheses within an actual link remain part of the URL at ${device.name}: ${JSON.stringify(parenthesized)}`);
      assert(parenthesized.text.includes(').'), `Closing punctuation remains visible at ${device.name}: ${JSON.stringify(parenthesized)}`);
      assert(parenthesized.text.includes('Verify (Continue verification).'), `Verification link and surrounding punctuation form a readable sentence at ${device.name}: ${JSON.stringify(parenthesized)}`);
      assert(parenthesized.display.every(value => value === 'inline') && !parenthesized.overflow, `Prose links stay inline without overflow at ${device.name}`);
      await client.evaluate(`document.querySelector('[data-testid="parenthesized-links"]').scrollIntoView({block:'center',behavior:'instant'})`);
      const proseScreenshot = await client.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-chat-prose-links-${device.name}.png`, Buffer.from(proseScreenshot.data, 'base64'));
      assert(staffLinks.some((link) => link.path === "/admin/customers" && link.text.startsWith("Open staff workspace") && link.ariaLabel === "Open staff workspace"), `A staff-authored admin message may retain role-gated internal navigation at ${device.name}: ${JSON.stringify(staffLinks)}`);
      assert(!staffLinks.some((link) => link.path.startsWith("/api")), `Even role-gated staff messages never expose API endpoints as CTAs at ${device.name}`);
      const screenshot = await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-chat-message-presentation-${device.name}.png`, Buffer.from(screenshot.data, "base64"));
      await client.evaluate(`document.querySelector('[data-testid="numbered-list"]').scrollIntoView({block:'start',behavior:'instant'})`);
      const numberedScreenshot = await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-chat-numbered-list-${device.name}.png`, Buffer.from(numberedScreenshot.data, "base64"));
      for (const surfaceId of ["gaffer-message", "gaffer-user-message", "renter-message", "admin-message"]) {
        await client.evaluate(`(()=>{for(const box of document.querySelectorAll('[data-testid$="-message"]'))box.style.display=box.dataset.testid==="${surfaceId}"?"block":"none";document.querySelector('[data-testid="${surfaceId}"]')?.scrollIntoView({block:'start',behavior:'instant'})})()`);
        await wait(100);
        const surfaceScreenshot = await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        fs.writeFileSync(`/tmp/dbc-chat-message-presentation-${device.name}-${surfaceId}.png`, Buffer.from(surfaceScreenshot.data, "base64"));
      }
      await client.evaluate(`for(const box of document.querySelectorAll('[data-testid$="-message"]'))box.style.display=""`);
      await client.evaluate(`document.querySelector('[data-testid="gaffer-message"] a[aria-label="Open contact form"]').focus()`);
      await client.cmd('Input.dispatchKeyEvent', {type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
      await client.cmd('Input.dispatchKeyEvent', {type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
      assert(await client.evaluate(`(()=>{const action=document.querySelector('[data-testid="gaffer-message"] a[href="https://verify.didit.me/session/abc"]');return document.activeElement===action && action.matches(':focus-visible') && getComputedStyle(action).outlineStyle!=='none'})()`), 'keyboard navigation exposes a visible focus indicator on verification');
      await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      assert(await client.evaluate(`parseFloat(getComputedStyle(document.querySelector('[data-testid="gaffer-message"] a[href="https://verify.didit.me/session/abc"]')).transitionDuration) <= 0.001`),'actions respect reduced motion');
      await client.cmd('Emulation.setEmulatedMedia',{features:[]});
      await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="gaffer-message"] a[href^="mailto:"]');link.addEventListener('click',event=>event.preventDefault());Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('Clipboard denied')}}});document.execCommand=()=>false;link.click()})()`);
      await wait(850);
      const failedCopy = await client.evaluate(`document.querySelector('[data-testid="gaffer-message"] a[href^="mailto:"]').parentElement.querySelector('[role=status]').textContent`);
      assert.equal(failedCopy, 'Couldn’t copy', `A refused email copy is not reported as successful at ${device.name}`);
      await client.evaluate(`document.querySelector('[data-testid="gaffer-message"] a[href^="mailto:"]').scrollIntoView({block:'center',behavior:'instant'})`);
      const failedCopyScreenshot = await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-chat-email-copy-failed-${device.name}.png`, Buffer.from(failedCopyScreenshot.data, "base64"));
      await client.evaluate(`(()=>{document.execCommand=()=>true;document.querySelector('[data-testid="gaffer-message"] a[href^="mailto:"]').click();document.dispatchEvent(new Event('visibilitychange'))})()`);
      await wait(850);
      const successfulCopy = await client.evaluate(`document.querySelector('[data-testid="gaffer-message"] a[href^="mailto:"]').parentElement.querySelector('[role=status]').textContent`);
      assert.equal(successfulCopy, 'Copied', `A visible-state event does not suppress the actual email fallback at ${device.name}`);
      await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="gaffer-message"] a[href^="mailto:"]');link.click();document.dispatchEvent(new Event('visibilitychange'));Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));delete document.visibilityState})()`);
      await wait(850);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-message"] a[href^="mailto:"]').parentElement.querySelector('[role=status]').textContent`),'',`A later hidden state still suppresses the fallback at ${device.name}`);
      const previousNavigations = contactNavigations;
      await client.evaluate(`document.querySelector('[data-testid="gaffer-message"] a[aria-label="Open contact form"]')?.click()`);
      for (let attempt = 0; attempt < 100 && contactNavigations === previousNavigations; attempt++) await wait(20);
      const contactRoute = await client.evaluate("({path:location.pathname,host:location.hostname})");
      assert.equal(contactRoute.path, "/contact", `The Gaffer contact action opens the contact route in the same tab at ${device.name}`);
      assert.equal(contactRoute.host, "127.0.0.1", `The Gaffer contact action stays on the current first-party site at ${device.name}`);
      assert.equal(contactNavigations, previousNavigations + 1, `The contact route receives the expected same-tab navigation at ${device.name}`);
      console.log(`PASS ${device.name}: ${JSON.stringify({ documentWidth: layout.documentWidth, surfaces: layout.surfaces.map((surface) => ({ id: surface.surface, width: surface.copyWidth, anchors: surface.anchors.length }))})}`);
    }
    console.log("PASS unified Gaffer, renter and admin chat-message rendering on mobile and desktop.");
  } finally {
    if (client) await client.close();
    server.close();
    if (browser) {
      const stopped = new Promise((resolve) => browser.once("exit", resolve));
      browser.kill("SIGTERM");
      await Promise.race([stopped, wait(2000)]);
    }
    if (!browser) fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
