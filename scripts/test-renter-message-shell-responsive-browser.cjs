/** Responsive geometry regression for the real renter ManagementShell + chat layout. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");

const root = path.resolve(__dirname, "..");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const aliases = new Map([
  ["next/link", `import React from "react";export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`],
  ["@/components/CheckoutResumeControl", `export function CheckoutResumeControl(){return null}`],
  ["@/components/account/useRecoverablePhoto", `import {useRef} from "react";export function useRecoverablePhoto(){return{imageRef:useRef(null),failed:false,onError(){}}}`],
  ["@/components/icons", `export function IconMenu({className,...props}){return <svg className={className} viewBox="0 0 24 24" aria-hidden="true" {...props}><path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor"/></svg>}`],
]);
const plugin = { name: "renter-message-shell-fixture", setup(build) {
  for (const [specifier, contents] of aliases) {
    const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    build.onResolve({ filter: new RegExp("^" + escaped + "$") }, () => ({ path: specifier, namespace: "shell-fixture" }));
    build.onLoad({ filter: /.*/, namespace: "shell-fixture" }, args => ({ loader: "jsx", resolveDir: root, contents: aliases.get(args.path) }));
  }
} };

(async () => {
  const entry = `import React from "react";
    import {createRoot} from "react-dom/client";
    import {ManagementShell} from "./src/components/management/ManagementShell";
    import chat from "./src/components/rentals/RentalConversation.module.css";
    function Conversation({support}){return <div id="renter-chat" className="tab-in">
      <div data-testid="fixture-renter-inbox" className={chat.inbox+" "+chat.renterInbox} data-renter-support={support?"true":"false"}>
      <aside data-testid="fixture-renter-directory" aria-label="Your conversations" className={chat.directory+" "+chat.renterDirectory+" flex gap-2 overflow-x-auto lg:flex-col"}>
        <h2>Conversations</h2><button className={chat.renterThread} aria-current="false"><span className={chat.renterThreadIcon}>G</span><span className={chat.renterThreadCopy}><strong>Account support</strong><small>Questions and help</small></span></button>
        <button className={chat.renterThread} aria-current="false"><span className={chat.renterThreadIcon}>FX</span><span className={chat.renterThreadCopy}><strong>Sony FX3 camera</strong><small>2 Jan – 4 Jan</small></span></button>
        <button className={chat.renterThread} aria-current="true"><span className={chat.renterThreadIcon}>L</span><span className={chat.renterThreadCopy}><strong>Sony 24–70mm lens</strong><small>3 Jan – 4 Jan</small></span></button>
        </aside>
        <section data-testid="fixture-renter-workspace" className={chat.conversation+" "+chat.workspace} aria-label="Current conversation">
          <header className={chat.header}><div className={chat.identity}><span className={chat.workspaceAvatar}>R</span><div><h3>{support?"Account support":"Sony FX3 camera"}</h3><span className={chat.supportStatus}>Gaffer available · team can join</span></div></div></header>
          <div data-testid="fixture-renter-main" className={chat.main}>
            <div data-testid="fixture-renter-main-content" className={chat.mainContent}>
              <div className={chat.bookingStrip}><div><h4>{support?"Account support":"Sony FX3 camera"}</h4><p>{support?"Questions and help":"2 Jan 2030 – 4 Jan 2030 · 1 listing"}</p></div><span className={chat.stage}>confirmed</span></div>
              <div data-testid="fixture-renter-messages" className={chat.messages+" management-conversation-messages"} aria-label="Rental conversation">
                \${Array.from({length:12},(_,i)=><article className={chat.message} data-fixture-message={i}><div className="management-conversation-message-row"><span>Renter</span><div className="management-conversation-message-copy">Synthetic message {i+1}: this long history is here to verify that the conversation scrolls inside its pane without pushing the composer below the viewport.</div></div></article>)}
              </div>
            </div>
            <footer className={chat.composer} data-testid="fixture-renter-composer"><form className={chat.composeForm}><textarea aria-label="Message" placeholder="Message…"/><button type="button" className={chat.sendButton}>Send</button></form></footer>
          </div>
        </section>
      </div>
    </div>}
    function App(){const support=new URLSearchParams(location.search).has("support");return <ManagementShell role="renter" title="Messages" name="Synthetic renter" email="renter@example.invalid" active="chat" screenOverride="messages" nav={[{key:"rentals",label:"My rentals",icon:"rentals"},{key:"chat",label:"Messages",icon:"messages",badge:2},{key:"profile",label:"Profile",icon:"people"}]} onNavigate={()=>{}} breadcrumb={<><button type="button">My account</button><i>/</i><strong>Messages</strong></>} actions={<div data-testid="account-top-actions"><button type="button" aria-label="Turn on chat notifications" title="Chat notifications">Notifications</button></div>}><Conversation support={support}/></ManagementShell>}
    createRoot(document.getElementById("root")).render(<App/>);`;
  const built = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, sourcefile: "renter-message-shell-fixture.tsx", loader: "tsx" },
    bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", jsx: "automatic", loader: { ".css": "local-css" }, tsconfig: path.join(root, "tsconfig.json"), plugins: [plugin],
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  });
  const globalCss = await postcss([require("@tailwindcss/postcss")({ base: root })]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const componentCss = built.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "";
  const page = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/style.css"><style>html,body,#root{width:100%;height:100%;margin:0;background:#101111;color:#f2ede4;font-family:Arial,sans-serif}body{overflow:auto}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>`;
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(built.outputFiles.find(file => file.path.endsWith(".js"))?.text ?? ""); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(globalCss.css + componentCss); }
    response.setHeader("content-type", "text/html"); response.end(page);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-renter-message-shell-"));
  const chrome = spawn(process.env.CHROME_BIN || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore" });
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) { try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { await wait(100); } }
    assert(port, "Headless Chrome starts for the renter Messages shell fixture");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect("about:blank"); await browser.cmd("Page.enable"); await browser.cmd("Runtime.enable");
    const widths = [320,390,760,768,1024,1280,1440];
    for (const width of widths) {
      const height = width < 600 ? 844 : 900;
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      for (const type of ["booking", "support"]) {
        const url = `http://127.0.0.1:${server.address().port}/${type === "support" ? "?support=1" : ""}`;
        await browser.cmd("Page.navigate", { url });
        for (let attempt = 0; attempt < 100 && !await browser.evaluate(`!!document.querySelector('[data-management-screen="messages"] .renterInbox')`); attempt++) await wait(50);
        await wait(80);
        if (width < 1024) {
          await browser.evaluate(`(()=>{const panel=document.querySelector('[data-testid="fixture-renter-directory"]'),button=panel?.querySelector('[aria-current="true"]');if(panel&&button)panel.scrollTo({left:panel.scrollLeft+button.getBoundingClientRect().left-panel.getBoundingClientRect().left,behavior:'smooth'})})()`);
          await wait(350);
        }
        const layout = await browser.evaluate(`(()=>{const rect=e=>{const r=e?.getBoundingClientRect();return e&&r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,scrollLeft:e.scrollLeft,scrollHeight:e.scrollHeight,clientHeight:e.clientHeight,scrollTop:e.scrollTop}:null},shell=document.querySelector('[data-management-role="renter"][data-management-screen="messages"]'),siteNav=shell?.previousElementSibling,nav=siteNav?.querySelector('header'),content=shell?.querySelector('main'),chat=document.querySelector('#renter-chat'),list=document.querySelector('[data-testid="fixture-renter-messages"]'),composer=document.querySelector('[data-testid="fixture-renter-composer"]'),directory=document.querySelector('[data-testid="fixture-renter-directory"]'),directoryItems=directory?.querySelectorAll('button'),activeDirectoryItem=directory?.querySelector('[aria-current="true"]'),priorDirectoryItem=directoryItems?.[directoryItems.length-2],outer=document.querySelector('[data-testid="fixture-renter-main-content"]'),get=s=>document.querySelector(s);return{viewport:{width:innerWidth,height:innerHeight},document:{width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight},shell:rect(shell),siteNav:rect(siteNav),managementHeader:rect(nav),content:rect(content),chat:rect(chat),inbox:rect(get('[data-testid="fixture-renter-inbox"]')),directory:rect(directory),directoryDisplay:getComputedStyle(directory).display,directoryOverflow:getComputedStyle(directory).overflowX,activeDirectoryItem:rect(activeDirectoryItem),priorDirectoryItem:rect(priorDirectoryItem),workspace:rect(get('[data-testid="fixture-renter-workspace"]')),main:rect(get('[data-testid="fixture-renter-main"]')),mainContent:rect(outer),messages:rect(list),composer:rect(composer),navExists:!!nav,topNotification:!!document.querySelector('[aria-label="Turn on chat notifications"]'),directoryHidden:directory&&getComputedStyle(directory).display==='none',messagesOverflow:list?getComputedStyle(list).overflowY:null,outerOverflow:outer?getComputedStyle(outer).overflowY:null,bodyOverflow:getComputedStyle(document.body).overflow}})()`);
        assert(layout.shell && Math.abs(layout.shell.top - layout.siteNav.bottom) < 2, `${type} shell starts below the measured site navigation at ${width}px: ${JSON.stringify(layout)}`);
        assert(layout.shell.bottom <= height + 1, `${type} shell ends inside the viewport at ${width}px: ${JSON.stringify(layout)}`);
        assert(layout.document.width <= width && layout.document.height <= height + 1, `${type} shell has no horizontal or vertical page tail at ${width}px: ${JSON.stringify(layout)}`);
        assert(layout.composer && layout.composer.bottom <= layout.shell.bottom + 1, `${type} composer remains inside the shell at ${width}px: ${JSON.stringify(layout)}`);
        assert(layout.messages && layout.messages.height >= 80 && layout.messages.scrollHeight > layout.messages.clientHeight, `${type} message history scrolls inside its own pane at ${width}px: ${JSON.stringify(layout)}`);
        assert(layout.directory.left >= layout.content.left - 1 && layout.directory.right <= layout.content.right + 1, `The ${type} conversation selector stays inside the content column after the navigation rail at ${width}px: ${JSON.stringify(layout)}`);
        if (width < 1024) assert(layout.activeDirectoryItem.left >= layout.directory.left - 1 && layout.activeDirectoryItem.right <= layout.directory.right + 1, `The selected ${type} conversation stays visible inside its horizontal selector at ${width}px: ${JSON.stringify(layout)}`);
        if (width >= 641 && width < 1024) assert(layout.priorDirectoryItem.left >= layout.directory.left - 1 && layout.priorDirectoryItem.right <= layout.directory.right + 1, `The prior ${type} conversation chip is not clipped beside the selected chip at ${width}px: ${JSON.stringify(layout)}`);
        if (width >= 1024) assert(layout.activeDirectoryItem.top >= layout.directory.top - 1 && layout.activeDirectoryItem.bottom <= layout.directory.bottom + 1, `The selected ${type} conversation stays visible in the vertical selector at ${width}px: ${JSON.stringify(layout)}`);
        assert(layout.topNotification, `The accessible chat notification action remains in the account top bar at ${width}px`);
        if (width <= 1023 && type === "booking") assert.equal(layout.outerOverflow, "hidden", `Normal renter chat has one vertical scroll boundary at ${width}px`);
        if (type === "booking" || width === 390 || width === 1440) fs.writeFileSync(`/tmp/dbc-renter-message-shell-${type}-${width}.png`, Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      }
    }
    console.log("PASS renter Messages shell viewport, scroll boundary, composer, bounded conversation selector, and top notification control at 320/390/760/768/1024/1280/1440 (synthetic conversation content).");
  } finally {
    if (browser) { browser.close(); try { await fetch(`${process.env.DBC_CDP_URL}/json/close/${browser.tabId}`); } catch {} }
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    server.close(); await wait(80); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
