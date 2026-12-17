const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const { spawn } = require("node:child_process"), esbuild = require("esbuild"), postcss = require("postcss");
const root = path.resolve(__dirname, ".."), source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{AdminHandoverSummary}from './src/components/admin/AdminHandoverSummary';const lineItems=[{title:'Sony FX3 cinema camera',start:Date.UTC(2026,10,6),end:Date.UTC(2026,10,7),pickupTime:'10:00',returnTime:'18:00'},{title:'Sony 24–70mm G Master lens',start:Date.UTC(2026,10,8),end:Date.UTC(2026,10,9),pickupTime:'12:00',returnTime:'16:00'}];const common={address:'The Grand Building, Trafalgar Square, London WC2N 5EJ',lineItems};const mode=new URLSearchParams(location.search).get('mode')||'roundtrip';const booking=mode==='pickup'?{...common,fulfilment:'pickup'}:mode==='oneway'?{...common,fulfilment:'delivery',deliveryLegs:'one_way'}:{...common,fulfilment:'delivery',deliveryLegs:'round_trip'};createRoot(document.getElementById('root')).render(<AdminHandoverSummary booking={booking} pickupAddress='The Grand Building, Trafalgar Square, London, WC2N 5EJ' pickupInstructions='Please meet outside the Waterstones bookstore.'/>);`;
  const bundle = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", alias: { "@": path.join(root, "src") } });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const server = http.createServer((req, res) => { if (req.url === "/bundle.js") { res.setHeader("content-type", "text/javascript"); return res.end(bundle.outputFiles[0].text); } if (req.url === "/style.css") { res.setHeader("content-type", "text/css"); return res.end(css.css); } res.setHeader("content-type", "text/html"); res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><title>DB Cinema admin fulfilment fixture</title><link rel="stylesheet" href="/style.css"><body style="margin:0;padding:8px;background:#101113;color:white;font:14px Arial"><main style="max-width:680px"><div id="root"></div></main><script src="/bundle.js"></script>'); });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-fulfilment-browser-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${directory}`], { stdio: "ignore" });
  let client;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) { try { port = fs.readFileSync(path.join(directory, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd("Page.enable");
    for (const width of [320, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: width === 320 });
      for (const [mode, expected] of [["roundtrip", /Delivery \+ return collection[\s\S]*Return collection point[\s\S]*Same as the delivery address above/i], ["oneway", /One-way delivery[\s\S]*Return address[\s\S]*Trafalgar Square/i], ["pickup", /In-person collection[\s\S]*Collection & return address[\s\S]*Trafalgar Square/i]]) {
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?mode=${mode}` });
        for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="admin-handover-summary"]')`); attempt++) await wait(50);
        const result = await client.evaluate(`(()=>{const element=document.querySelector('[data-testid="admin-handover-summary"]');return {title:document.title,body:element.innerText,documentWidth:document.documentElement.scrollWidth,bounds:element.getBoundingClientRect().toJSON(),font:getComputedStyle(element).fontFamily}})()`);
        assert.equal(result.title, "DB Cinema admin fulfilment fixture"); assert.match(result.body, expected, `${mode} has an explicit, accurate return destination`); assert.match(result.body, /WC2N 5EJ/); assert.match(result.body, /16:00/); assert(result.documentWidth <= width && result.bounds.right <= width, JSON.stringify(result));
        if (mode === "roundtrip") fs.writeFileSync(`/tmp/dbc-admin-fulfilment-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
        console.log(`${width}px ${mode}: bounds ${Math.round(result.bounds.width)}px, font ${result.font}`);
      }
    }
  } finally { if (client) client.close(); chrome.kill(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
