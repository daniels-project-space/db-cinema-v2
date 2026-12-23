const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const esbuild = require("esbuild");
const postcss = require("postcss");
const root = path.resolve(__dirname, "..");
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const entry = `import React from "react"; import { createRoot } from "react-dom/client";
    import { CookieConsent } from "./src/components/CookieConsent";
    createRoot(document.getElementById("root")).render(<><main style={location.pathname === "/account" ? {padding:"24px"} : {height:"200vh"}}>{location.pathname === "/account" ? <><div id="account-cookie-consent"/><h1>Sign in</h1><input aria-label="Email"/><button type="button">Email me a sign-in link</button></> : "Public page"}</main><CookieConsent /></>);`;
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false,
    format: "iife", platform: "browser", jsx: "automatic",
    plugins: [{ name: "cookie-fixtures", setup(build) {
      build.onResolve({ filter: /^(next\/link|next\/navigation|@\/lib\/analytics|@\/lib\/firstPartyAnalytics)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "jsx", resolveDir: root, contents:
        args.path === "next/link" ? 'import React from "react";export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}'
          : args.path === "next/navigation" ? 'export const usePathname=()=>location.pathname;'
          : args.path === "@/lib/analytics" ? 'export const readConsent=()=>null;export const isAdminPath=p=>p.startsWith("/admin");export const applyConsent=choice=>window.applied=choice;'
          : 'export const onAnalyticsConsentChange=()=>()=>{};' }));
    } }],
  });
  const css = (await postcss([require("@tailwindcss/postcss")()]).process(
    fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") }
  )).css;
  const server = http.createServer((req, res) => {
    if (req.url === "/bundle.js") { res.setHeader("content-type", "text/javascript"); return res.end(bundle.outputFiles[0].text); }
    if (req.url === "/styles.css") { res.setHeader("content-type", "text/css"); return res.end(css); }
    res.setHeader("content-type", "text/html");
    res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><link rel="stylesheet" href="/styles.css">' + (req.url.includes('no-observer') ? '<script>window.ResizeObserver=undefined</script>' : '') + '<div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const chrome = await launchHeadlessChrome();
  process.env.DBC_CDP_URL = "http://127.0.0.1:" + chrome.port;
  let browser;
  try {
    browser = await connect();
    for (const width of [320, 390, 768, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 740, deviceScaleFactor: 1, mobile: width < 600 });
      await browser.cmd("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/" });
      for (let i = 0; i < 100 && !await browser.evaluate('!!document.querySelector("[data-testid=cookie-consent-container]")'); i++) await wait(50);
      const layout = await browser.evaluate(`(()=>{const panel=document.querySelector('[data-testid=cookie-consent-container]'), r=panel.getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,width:r.width,scroll:document.documentElement.scrollWidth,buttons:[...panel.querySelectorAll('button')].map(b=>{let q=b.getBoundingClientRect();return {left:q.left,right:q.right,height:q.height}})}})()`);
      assert(layout.left >= 0 && layout.right <= width && layout.scroll <= width && layout.bottom <= 740, JSON.stringify(layout));
      assert(width >= 640 || layout.width >= width - 25, "Mobile notice uses the available width");
      assert(layout.buttons.length === 2 && layout.buttons.every(b => b.height >= 44 && b.left >= layout.left && b.right <= layout.right), JSON.stringify(layout));
      assert(await browser.evaluate(`parseInt(document.documentElement.style.getPropertyValue('--cookie-consent-space')) >= document.querySelector('[data-testid=cookie-consent-container]').getBoundingClientRect().height`), "Page content reserves room for the visible notice");
      if (width < 1024) {
        await browser.evaluate(`(()=>{const dock=document.createElement('div');dock.dataset.mobileBookingDock='true';dock.style.cssText='position:fixed;inset:auto 0 0;height:60px;z-index:40;background:#222';dock.innerHTML='<button style="height:44px">Choose dates</button>';document.body.appendChild(dock)})()`);
        const clearance = await browser.evaluate(`(()=>{const notice=document.querySelector('[data-testid=cookie-consent-container]').getBoundingClientRect(),dock=document.querySelector('[data-mobile-booking-dock]').getBoundingClientRect(),button=document.querySelector('[data-mobile-booking-dock] button').getBoundingClientRect();return {noticeTop:notice.top,noticeBottom:notice.bottom,dockTop:dock.top,buttonClickable:document.elementFromPoint(button.left+button.width/2,button.top+button.height/2)?.textContent==='Choose dates'}})()`);
        assert(clearance.noticeTop >= 0 && clearance.noticeBottom <= clearance.dockTop && clearance.buttonClickable, `Cookie controls leave the listing booking bar accessible at ${width}px: ${JSON.stringify(clearance)}`);
        fs.writeFileSync(path.join(require('node:os').tmpdir(), `dbc-cookie-booking-dock-${width}.png`), Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate(`document.querySelector('[data-mobile-booking-dock]').remove()`);
      }
      await browser.evaluate(`window.dispatchEvent(new CustomEvent('dbc:gaffer-chat-open',{detail:{open:true}}))`);
      for (let i=0;i<50&&!await browser.evaluate(`document.querySelector('[data-testid=cookie-consent-container]').hidden`);i++) await wait(30);
      assert(await browser.evaluate(`document.querySelector('[data-testid=cookie-consent-container]').hidden`), "Consent does not cover the open chat");
      assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid=cookie-consent-container]')).display`),'none', 'The hidden notice cannot intercept chat controls');
      await browser.evaluate(`window.dispatchEvent(new CustomEvent('dbc:gaffer-chat-open',{detail:{open:false}}))`);
      for (let i=0;i<50&&await browser.evaluate(`document.querySelector('[data-testid=cookie-consent-container]').hidden`);i++) await wait(30);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid=cookie-consent-container]').hidden`),false);
      const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(require("node:os").tmpdir(), `dbc-cookie-consent-${width}.png`), Buffer.from(screenshot.data, "base64"));
      await browser.evaluate(`document.querySelector('[data-testid=cookie-consent-container] button').click()`);
      assert.equal(await browser.evaluate("window.applied"), "denied");
      assert.equal(await browser.evaluate('!!document.querySelector("[data-testid=cookie-consent-container]")'), false);
      for (let i=0;i<50&&await browser.evaluate(`!!document.documentElement.style.getPropertyValue('--cookie-consent-space')`);i++) await wait(30);
      assert.equal(await browser.evaluate(`document.documentElement.style.getPropertyValue('--cookie-consent-space')`), "", "Dismissal releases the reserved space");
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 740, deviceScaleFactor: 1, mobile: true });
    await browser.cmd("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/?no-observer" });
    for (let i=0;i<100&&!await browser.evaluate(`location.search === '?no-observer' && !!document.querySelector('[data-testid=cookie-consent-container]') && !!document.documentElement.style.getPropertyValue('--cookie-consent-space')`);i++) await wait(50);
    assert.equal(await browser.evaluate(`typeof ResizeObserver`), "undefined");
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
    await browser.evaluate(`window.dispatchEvent(new Event('resize'))`);
    for (let i=0;i<50&&!await browser.evaluate(`parseInt(document.documentElement.style.getPropertyValue('--cookie-consent-space')) >= document.querySelector('[data-testid=cookie-consent-container]').getBoundingClientRect().height`);i++) await wait(30);
    assert(await browser.evaluate(`parseInt(document.documentElement.style.getPropertyValue('--cookie-consent-space')) >= document.querySelector('[data-testid=cookie-consent-container]').getBoundingClientRect().height`), "Resize fallback preserves page space without ResizeObserver");
    await browser.evaluate(`document.querySelector('[data-testid=cookie-consent-container] button').click()`);
    for (let i=0;i<50&&await browser.evaluate(`!!document.documentElement.style.getPropertyValue('--cookie-consent-space')`);i++) await wait(30);
    assert.equal(await browser.evaluate(`document.documentElement.style.getPropertyValue('--cookie-consent-space')`), "", "Fallback clears page space after dismissal");
    const noObserver = await browser.cmd("Page.addScriptToEvaluateOnNewDocument", { source: "window.ResizeObserver = undefined" });
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
    await browser.cmd("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/?no-observer" });
    for (let i=0;i<100&&!await browser.evaluate(`!!document.querySelector('[data-testid=cookie-consent-container]') && !!document.documentElement.style.getPropertyValue('--cookie-consent-space')`);i++) await wait(50);
    assert.equal(await browser.evaluate(`typeof ResizeObserver`), "undefined");
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 740, deviceScaleFactor: 1, mobile: true });
    for (let i=0;i<100&&!await browser.evaluate(`parseInt(document.documentElement.style.getPropertyValue('--cookie-consent-space')) >= document.querySelector('[data-testid=cookie-consent-container]').getBoundingClientRect().height + 24`);i++) await wait(30);
    assert(await browser.evaluate(`parseInt(document.documentElement.style.getPropertyValue('--cookie-consent-space')) >= document.querySelector('[data-testid=cookie-consent-container]').getBoundingClientRect().height + 24`), "Without ResizeObserver, the notice reserves its new height after resize");
    await browser.evaluate(`document.querySelector('[data-testid=cookie-consent-container] button').click()`);
    for (let i=0;i<50&&await browser.evaluate(`!!document.documentElement.style.getPropertyValue('--cookie-consent-space')`);i++) await wait(30);
    assert.equal(await browser.evaluate(`document.documentElement.style.getPropertyValue('--cookie-consent-space')`), "", "Without ResizeObserver, dismissal releases the reserved space");
    await browser.cmd("Page.removeScriptToEvaluateOnNewDocument", { identifier: noObserver.identifier });
    await browser.cmd("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/checkout" });
    for (let i = 0; i < 100 && !await browser.evaluate('!!document.querySelector("[data-testid=cookie-consent-container]")'); i++) await wait(50);
    assert.equal(await browser.evaluate('getComputedStyle(document.querySelector("[data-testid=cookie-consent-container]")).position'), "relative");
    for (const width of [320,390,1280]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 740, deviceScaleFactor: 1, mobile: width < 600 });
      await browser.cmd("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/account" });
      for (let i=0;i<100&&!await browser.evaluate(`!!document.querySelector('[data-testid=cookie-consent-container]')`);i++) await wait(50);
      const state=await browser.evaluate(`(()=>{const notices=[...document.querySelectorAll('[data-testid=cookie-consent-container]')];const button=[...document.querySelectorAll('button')].find(x=>x.textContent==='Email me a sign-in link');const nr=notices[0].getBoundingClientRect(),br=button.getBoundingClientRect();return {count:notices.length,position:getComputedStyle(notices[0]).position,noticeBottom:nr.bottom,buttonTop:br.top,buttonBottom:br.bottom,width:document.documentElement.scrollWidth}})()`);
      assert(state.count===1&&state.position==='relative'&&state.noticeBottom<=state.buttonTop&&state.width<=width,`Account consent never covers its sign-in action at ${width}px: ${JSON.stringify(state)}`);
      fs.writeFileSync(path.join(require('node:os').tmpdir(),`dbc-cookie-account-inline-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await browser.evaluate(`document.querySelector('[data-testid=cookie-consent-container] button').click()`);
      assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid=cookie-consent-container]')`),false);
    }
    console.log("PASS cookie consent at 320/390/768/1440px, action targets, choice, inline checkout and unobscured account sign-in.");
  } finally { browser?.close(); await chrome.close(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
