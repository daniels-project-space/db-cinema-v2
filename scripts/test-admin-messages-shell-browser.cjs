const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");
const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const membershipBrowser = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", membershipBrowser.slice(0, membershipBrowser.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const root = path.resolve(__dirname, "..");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  // Use the real management shell styles with a synthetic inbox and disclosure.
  const build = await esbuild.build({
    stdin: { contents: `import styles from "./src/components/management/ManagementShell.module.css";
      document.body.innerHTML = '<div class="'+styles.management+'"><main class="'+styles.shell+'" data-management-role="admin" data-management-screen="messages"><section class="'+styles.content+'" id="content"><div role="status" data-management-notice><span>An older email could not be moved into Messages.</span><button>Retry import</button></div><details data-testid="admin-other-requests"><summary>Other requests · 13</summary><div style="height:600px">Request list</div></details><div id="inbox">Inbox</div></section></main></div>'; `, resolveDir: root },
    bundle: true, write: false, outfile: "fixture.js",
    logLevel: "silent",
  });
  const js = build.outputFiles.find(file => file.path.endsWith(".js")).text;
  const css = build.outputFiles.find(file => file.path.endsWith(".css")).text;
  const server = http.createServer((req, res) => {
    if (req.url === "/fixture.js") {res.setHeader("Content-Type","text/javascript");res.end(js);return;}
    if (req.url === "/fixture.css") {res.setHeader("Content-Type","text/css");res.end(css);return;}
    res.setHeader("Content-Type","text/html");
    res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0}#content{height:700px!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;padding:0!important}#inbox{background:#242424}</style><script defer src="/fixture.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const launched = await launchHeadlessChrome();
  let client;
  try {
    process.env.DBC_CDP_URL = `http://127.0.0.1:${launched.port}`;
    client = await connect(`http://127.0.0.1:${server.address().port}`);
    for (const width of [320,390,768,1024,1280,1440]) {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:width<641});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?width=${width}`});
      for (let i=0;i<80 && !await client.evaluate('!!document.querySelector("#inbox")');i++) await wait(50);
      const geometry = () => client.evaluate(`(() => {const d=document.querySelector('details'), c=document.querySelector('#content'), i=document.querySelector('#inbox'), n=document.querySelector('[data-management-notice]');return {details:d.getBoundingClientRect().height,content:c.getBoundingClientRect().height,inbox:i.getBoundingClientRect().height,notice:n.getBoundingClientRect().height,scroll:d.scrollHeight,open:d.open}})()`);
      let box = await geometry();
      assert.equal(box.open,false);
      assert.ok(box.notice < 100, `Import failure notice must stay compact at ${width}px: ${JSON.stringify(box)}`);
      assert.ok(box.details < 100, `Closed disclosure must be compact at ${width}px: ${JSON.stringify(box)}`);
      assert.ok(box.inbox > 550, `Inbox should use the remaining height at ${width}px`);
      if (width === 390 && process.env.DBC_SHELL_SCREENSHOT) {
        const shot = await client.cmd("Page.captureScreenshot", {format:"png"});
        fs.writeFileSync(process.env.DBC_SHELL_SCREENSHOT, Buffer.from(shot.data,"base64"));
      }
      await client.evaluate("document.querySelector('summary').click()");
      box = await geometry();
      assert.equal(box.open,true);
      assert.ok(box.details <= box.content * .4 + 2, `Expanded requests must not displace inbox at ${width}px`);
      assert.ok(box.scroll > box.details, `Expanded requests remain scrollable at ${width}px`);
      await client.evaluate("document.querySelector('summary').click()");
      assert.ok((await geometry()).details < 100);
      console.log(`PASS messages shell disclosure ${width}px`);
    }
  } finally {
    if (client) {client.close();await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`).catch(()=>{});}
    await launched.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
