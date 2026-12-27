const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const inboxSource = fs.readFileSync(path.join(root, "src/components/admin/RentalInbox.tsx"), "utf8");
assert.match(inboxSource, /aria-haspopup="dialog"[\s\S]{0,180}aria-expanded=\{reviewQueueOpen\}/,
  "Review queue is a single explicit action, not an always-open notification rail");
assert.match(inboxSource, /<dialog[\s\S]{0,220}aria-labelledby="admin-review-queue-title"[\s\S]{0,120}data-testid="admin-review-queue-dialog"/,
  "Review actions open in a labelled modal presentation");
assert.match(inboxSource, /dialog\.showModal\(\)/,
  "Review queue uses the native modal dialog");
assert.match(inboxSource, /onCancel=\{event => \{ event\.preventDefault\(\); setReviewQueueOpen\(false\); \}\}/,
  "Review dialog can be dismissed with Escape");
assert.doesNotMatch(inboxSource, /<details className=\{chatStyles\.inboxChecks\}/,
  "The old narrow alert carousel is removed");

const wait = delay => new Promise(resolve => setTimeout(resolve, delay));
const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
*{box-sizing:border-box}html,body{margin:0;background:#111313;color:#eee;font:14px Arial,sans-serif}.top{height:60px;background:#080909}.page{height:calc(100dvh - 60px);padding:12px;display:flex;flex-direction:column;min-height:0}.toolbar{height:44px;display:flex;align-items:center;justify-content:space-between;flex:none}.inbox{display:grid;grid-template-columns:clamp(280px,32%,410px) minmax(0,1fr);flex:1;min-height:0;border:1px solid #ffffff20}.list,.conversation{min-width:0;min-height:0;padding:12px}.conversation{border-left:1px solid #ffffff20}.trigger{min-height:36px;border:1px solid #ffffff20;border-radius:20px;background:#202221;color:#eee;padding:0 12px}.overlay{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;padding:8px;background:#080909cc;backdrop-filter:blur(8px)}.overlay[hidden]{display:none!important}.dialog{width:min(100%,1024px);max-height:min(90dvh,850px);display:flex;flex-direction:column;overflow:hidden;border:1px solid #ffffff25;border-radius:24px;background:linear-gradient(145deg,#202221,#131515);box-shadow:0 30px 90px #000c}.dialog header{flex:none;padding:18px;border-bottom:1px solid #ffffff15;display:flex;justify-content:space-between;gap:12px}.dialogContent{min-height:0;overflow:auto;overscroll-behavior:contain;padding:12px}.dialogClose{appearance:none;min-width:40px;height:40px;border:1px solid #ffffff20;border-radius:12px;background:#ffffff08;color:#eee;font-size:20px}.empty{padding:18px;border:1px solid #9de3bc24;border-radius:16px;background:#9de3bc08;color:#d7f0e2;line-height:1.5}
@media(max-width:767px){.page{padding:8px}.inbox{display:block}.list{height:100%;overflow:auto}.conversation{display:none}.dialogContent{grid-template-columns:minmax(0,1fr)}}
</style></head><body><div class="top"></div><main class="page"><header class="toolbar"><h2>Inbox</h2><button id="open" class="trigger" aria-haspopup="dialog" aria-expanded="false">Review queue</button></header><section class="inbox"><aside class="list"><button class="trigger">Rentals · 2</button><button class="trigger">Support · 1</button><button class="trigger">Email · 1</button><p>Search conversations</p></aside><div class="conversation"><div class="empty">Choose a conversation</div></div></section></main><div id="overlay" class="overlay" hidden><section id="dialog" class="dialog" role="dialog" aria-modal="true" aria-labelledby="title" tabindex="-1"><header><div><h3 id="title">Review queue</h3><p>Current items that need a team action.</p></div><button id="close" class="dialogClose" aria-label="Close review queue">×</button></header><div class="dialogContent"><p role="status" class="empty">No current items need review.</p></div></section></div><script>
const overlay=document.querySelector('#overlay'),dialog=document.querySelector('#dialog'),openButton=document.querySelector('#open'),closeButton=document.querySelector('#close');let oldOverflow='';function close(){overlay.hidden=true;openButton.setAttribute('aria-expanded','false');document.body.style.overflow=oldOverflow;openButton.focus()}openButton.onclick=()=>{oldOverflow=document.body.style.overflow;document.body.style.overflow='hidden';overlay.hidden=false;openButton.setAttribute('aria-expanded','true');dialog.focus()};closeButton.onclick=close;overlay.onmousedown=e=>{if(e.target===overlay)close()};document.onkeydown=e=>{if(e.key==='Escape'&&!overlay.hidden)close()};
</script></body></html>`;

(async () => {
  const server = http.createServer((_request, response) => { response.writeHead(200, { "Content-Type": "text/html" }); response.end(html); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-review-queue-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let client;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port, "Headless browser did not start");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
    const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
    client = await connect(); await client.cmd("Page.enable"); await client.cmd("Runtime.enable");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (const width of [320, 390, 1024, 1280, 1600]) {
      const mobile = width < 768;
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile });
      await wait(50);
      const closed = await client.evaluate(`({width:innerWidth,height:innerHeight,docWidth:document.documentElement.scrollWidth,docHeight:document.documentElement.scrollHeight,overlayHidden:document.querySelector('#overlay').hidden,inbox:document.querySelector('.inbox').getBoundingClientRect().toJSON()})`);
      assert.equal(closed.docWidth, width, `${width}px closed inbox has no horizontal clipping: ${JSON.stringify(closed)}`);
      assert(closed.docHeight <= 901, `${width}px inbox has no scroll tail: ${JSON.stringify(closed)}`);
      await client.evaluate("document.querySelector('#open').click()"); await wait(50);
      const open = await client.evaluate(`(()=>{const o=document.querySelector('#overlay').getBoundingClientRect(),d=document.querySelector('#dialog').getBoundingClientRect();return {width:innerWidth,height:innerHeight,docWidth:document.documentElement.scrollWidth,docHeight:document.documentElement.scrollHeight,overlay:{left:o.left,right:o.right,top:o.top,bottom:o.bottom},dialog:{left:d.left,right:d.right,top:d.top,bottom:d.bottom,width:d.width,height:d.height},expanded:document.querySelector('#open').getAttribute('aria-expanded'),overflow:document.body.style.overflow}})()`);
      assert.equal(open.docWidth, width, `${width}px open review queue fits the viewport`);
      assert(open.dialog.left >= 0 && open.dialog.right <= width+1, `${width}px review dialog stays within screen: ${JSON.stringify(open)}`);
      assert(open.dialog.top >= 0 && open.dialog.bottom <= open.height+1, `${width}px review dialog stays within screen height: ${JSON.stringify(open)}`);
      assert.equal(open.expanded, "true"); assert.equal(open.overflow, "hidden");
      assert.equal(await client.evaluate("document.querySelectorAll('#dialog .card').length"), 0,
        `${width}px empty review queue does not render placeholder cards`);
      assert.match(await client.evaluate("document.querySelector('#dialog [role=status]').textContent"), /No current items need review/,
        `${width}px empty review queue states that it is clear`);
      if (width === 390 || width === 1024 || width === 1280) {
        const image = await client.cmd("Page.captureScreenshot", { format: "png" });
        const label = mobile ? "mobile" : width < 1151 ? "tablet" : "desktop";
        fs.writeFileSync(`/tmp/dbc-admin-review-queue-${label}.png`, Buffer.from(image.data, "base64"));
      }
      await client.evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))"); await wait(20);
      assert.equal(await client.evaluate("document.querySelector('#overlay').hidden"), true, `${width}px Escape closes the review dialog`);
      console.log(`PASS review queue ${width}px`);
    }
  } finally {
    if (client) { client.close(); await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`).catch(() => {}); }
    if (chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await exited; }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await wait(250);
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
