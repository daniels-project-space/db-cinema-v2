const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");
const root = path.resolve(__dirname, "..");
const testHelpers = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", testHelpers.slice(0, testHelpers.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-gaffer-chat-avatar-"));
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { ChatAvatar } from './src/components/rentals/ChatIdentity';
    function App(){return <main style={{minHeight:'100vh',padding:24,background:'#101112',color:'#f4efe8'}}><h1>Gaffer identity</h1><div data-testid="avatar-frame" style={{display:'flex',alignItems:'center',gap:12,padding:20,border:'1px solid #ffffff20',borderRadius:20,background:'linear-gradient(145deg,#242527,#141517)'}}><ChatAvatar sender="bot" /><span>Gaffer · rental support</span></div></main>}
    createRoot(document.getElementById('root')).render(<App/>);
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" },
    outfile: path.join(directory, "fixture.js"),
    bundle: true,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    tsconfig: path.join(root, "tsconfig.json"),
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  });
  const css = (await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css;
  const server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") { response.setHeader("content-type", "application/javascript"); return response.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
    if (request.url === "/fixture.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Gaffer chat identity</title><link rel="stylesheet" href="/fixture.css"><style>html,body{margin:0}body{font:14px/1.5 Arial,sans-serif}</style><div id="root"></div><script src="/fixture.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let client;
  let browser;
  try {
    if (!process.env.DBC_CDP_URL) {
      const profile = path.join(directory, "chrome");
      browser = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
      const portFile = path.join(profile, "DevToolsActivePort");
      for (let attempt = 0; attempt < 100 && !fs.existsSync(portFile); attempt++) await wait(100);
      if (!fs.existsSync(portFile)) throw Error("Temporary Chrome did not start");
      process.env.DBC_CDP_URL = `http://127.0.0.1:${fs.readFileSync(portFile, "utf8").split("\n")[0]}`;
    }
    client = await connect("about:blank");
    await client.cmd("Page.enable");
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const device of [{ name: "mobile-320", width: 320, height: 844, mobile: true }, { name: "mobile-390", width: 390, height: 844, mobile: true }, { name: "desktop-1440", width: 1440, height: 960, mobile: false }]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { ...device, deviceScaleFactor: 1 });
      await client.cmd("Emulation.setEmulatedMedia", { features: [] });
      await client.cmd("Page.navigate", { url: origin });
      for (let attempt = 0; attempt < 100 && !await client.evaluate("!!document.querySelector('[data-testid=avatar-frame] svg[aria-label=Gaffer]')"); attempt++) await wait(50);
      await wait(100);
      const view = await client.evaluate(`(()=>{
        const avatar=document.querySelector('[data-testid="avatar-frame"] > span');
        const svg=avatar?.querySelector('svg[aria-label="Gaffer"]');
        const rect=avatar?.getBoundingClientRect();
        const svgRect=svg?.getBoundingClientRect();
        const orbit=svg?.querySelectorAll('g');
        const styles=[...(orbit??[])].map(group=>getComputedStyle(group));
        return {width:innerWidth,documentWidth:document.documentElement.scrollWidth,label:svg?.getAttribute('aria-label'),box:rect&&{width:rect.width,height:rect.height},icon:svgRect&&{width:svgRect.width,height:svgRect.height},background:avatar&&getComputedStyle(avatar).backgroundImage,border:avatar&&getComputedStyle(avatar).borderTopColor,groups:[...(orbit??[])].map((group,index)=>({className:group.getAttribute('class'),animationName:styles[index]?.animationName,animationDuration:styles[index]?.animationDuration})),rings:svg?.querySelectorAll('circle').length,blades:svg?.querySelectorAll('path').length};
      })()`);
      assert.equal(view.label, "Gaffer", `${device.name}: bot avatar remains clearly labeled for assistive technology`);
      assert.deepEqual(view.box, {width: 32, height: 32}, `${device.name}: Gaffer mark fits the shared chat avatar size`);
      assert.deepEqual(view.icon, {width: 28, height: 28}, `${device.name}: aperture is centered at the intended avatar scale`);
      assert(view.background.includes("gradient") && view.border.toLowerCase() !== "rgba(0, 0, 0, 0)", `${device.name}: Gaffer avatar uses the warm glass tile instead of the previous flat green badge`);
      assert(view.groups.length === 2 && view.groups.every(group => group.animationName === "spin" && group.animationDuration !== "0s"), `${device.name}: blades and counter-orbit animate: ${JSON.stringify(view.groups)}`);
      assert(view.rings >= 3 && view.blades >= 6, `${device.name}: custom iris has visible orbit rings, core and blades`);
      assert(view.documentWidth <= device.width, `${device.name}: chat avatar causes no horizontal overflow`);
      const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(directory, `gaffer-chat-avatar-${device.width}.png`), Buffer.from(screenshot.data, "base64"));
    }
    await client.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const reduced = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="avatar-frame"] svg g')].map(group=>getComputedStyle(group).animationName))()`);
    assert(reduced.every(name => name === "none"), `Reduced-motion preference stops decorative spin: ${JSON.stringify(reduced)}`);
    console.log("PASS Gaffer golden aperture avatar at 320px, 390px and 1440px; reduced motion disables both spins");
    console.log(`Screenshots: ${directory}`);
  } finally {
    if (client) { try { await client.close(); } catch {} }
    if (browser && browser.exitCode === null) { browser.kill("SIGTERM"); await new Promise(resolve => browser.once("exit", resolve)); }
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
