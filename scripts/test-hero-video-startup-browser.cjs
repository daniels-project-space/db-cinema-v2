const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const stillOnTop = `(() => {
  const still=document.querySelector('img[src="/intro-poster.jpg"]');
  const z=node=>Number.parseInt(getComputedStyle(node).zIndex,10)||0;
  return !!still&&still.complete&&still.naturalWidth>0
    && [...document.querySelectorAll('video')].every(video=>z(still)>z(video));
})()`;

function verifyHeroRenditionAssets() {
  const renditions = {
    desktop: ["intro.mp4", "intro2.mp4", "loop.mp4"],
    portrait: ["intro-mobile-portrait.mp4", "intro2-mobile-portrait.mp4", "loop-mobile-portrait.mp4"],
    landscape: ["intro-mobile.mp4", "intro2-mobile.mp4", "loop-mobile.mp4"],
  };
  const expected = { desktop: [1920, 1080], portrait: [750, 1080], landscape: [854, 480] };
  const assets = {};
  for (const [variant, filenames] of Object.entries(renditions)) {
    assets[variant] = filenames.map(filename => {
      const result = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,pix_fmt", "-of", "json", path.join(root, "public", filename)], { encoding: "utf8" });
      if (result.error?.code === "ENOENT") return null;
      assert.equal(result.status, 0, `ffprobe reads the ${variant} video asset ${filename}: ${result.stderr}`);
      const stream = JSON.parse(result.stdout).streams[0];
      assert.deepEqual([stream.width, stream.height], expected[variant], `${filename} retains the approved ${variant} resolution`);
      assert.equal(stream.codec_name, "h264", `${filename} remains H.264 for broad browser playback`);
      assert.equal(stream.pix_fmt, "yuv420p", `${filename} remains broadly hardware-decodable yuv420p`);
      const fallbackName = filename.replace(/\.mp4$/, ".webm");
      const fallbackPath = path.join(root, "public", fallbackName);
      assert(fs.statSync(fallbackPath).size > 0, `Ship the VP9 fallback for ${filename}`);
      const fallback = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height", "-of", "json", fallbackPath], { encoding: "utf8" });
      assert.equal(fallback.status, 0, `ffprobe reads the ${fallbackName} fallback: ${fallback.stderr}`);
      assert.deepEqual(JSON.parse(fallback.stdout).streams[0], {
        codec_name: "vp9", width: stream.width, height: stream.height,
      }, `${fallbackName} preserves the original framing and resolution`);
      return { filename, ...stream };
    });
    if (assets[variant].every(Boolean)) {
      assert.deepEqual(assets[variant].map(asset => [asset.width, asset.height]), Array(3).fill(expected[variant]), `The first, second and looping shot all use the same ${variant} frame size`);
    }
  }
  const fidelity = spawnSync("ffmpeg", ["-hide_banner", "-i", path.join(root, "public/intro-mobile-portrait.mp4"), "-i", path.join(root, "public/intro.mp4"), "-filter_complex", "[1:v]crop=750:1080:(iw-750)/2:0[ref];[0:v][ref]ssim", "-f", "null", "-"], { encoding: "utf8" });
  if (fidelity.error?.code !== "ENOENT") {
    assert.equal(fidelity.status, 0, `ffmpeg compares the first portrait shot: ${fidelity.stderr}`);
    const score = Number(fidelity.stderr.match(/All:([\d.]+)/)?.[1]);
    assert(score >= 0.992, `The first portrait retains source detail (SSIM ${score})`);
    assert(fs.statSync(path.join(root, "public/intro-mobile-portrait.mp4")).size <= 3_500_000, "The portrait rendition stays bounded for mobile connections");
  }
  return assets;
}

async function main() {
  const assetMetadata = verifyHeroRenditionAssets();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-hero-video-"));
  const entry = path.join(dir, "fixture.tsx");
  fs.writeFileSync(entry, `import React,{useEffect,useState} from "react";import{HeroCinematic}from${JSON.stringify(path.join(root, "src/components/HeroCinematic.tsx"))};import{HeroCategoryCounts}from${JSON.stringify(path.join(root, "src/components/HeroCategoryCounts.tsx"))};export function App(){const[ready,setReady]=useState(false);useEffect(()=>{window.__deliverHeroCounts=()=>setReady(true)},[]);return <main style={{position:"relative",height:"100vh",minHeight:640,overflow:"hidden",background:"#08080a"}}><HeroCinematic categoryCallouts={ready?<HeroCategoryCounts categories={[{name:"Cameras",count:12}]}/>:null} rating={{ratingValue:4.73,reviewCountLabel:"1300+"}}/></main>}`);
  const browserEntry = path.join(dir, "hydrate.tsx");
  fs.writeFileSync(browserEntry, `import React from "react";import{hydrateRoot}from"react-dom/client";import{App}from"./fixture";hydrateRoot(document.getElementById("root"),<App/>);`);
  const modules = {
    "next/link": `import React from "react";export default function Link({href,children,prefetch,...props}){return <a href={href} {...props}>{children}</a>}`,
    "@/components/GafferCall": `import React from "react";export function GafferCall({label,className}){return <button className={className}>{label}</button>}`,
    "@/components/icons": `import React from "react";export const IconArrowRight=props=><span aria-hidden="true" {...props}>→</span>;export const IconStar=props=><span aria-hidden="true" {...props}>★</span>`,
  };
  const plugin = {
    name: "hero-video-component-fixture",
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => modules[args.path] ? { path: args.path, namespace: "fixture" } : undefined);
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "jsx", resolveDir: root, contents: modules[args.path] }));
    },
  };

  let browser;
  let chrome;
  let server;
  let profile;
  try {
    const esbuild = require("esbuild");
    const sharedBuild = {
      absWorkingDir: root,
      nodePaths: [path.join(root, "node_modules")],
      bundle: true,
      jsx: "automatic",
      tsconfig: path.join(root, "tsconfig.json"),
      plugins: [plugin],
    };
    const ssrBundle = await esbuild.build({ ...sharedBuild, entryPoints: [entry], write: false, platform: "node", format: "cjs", packages: "external" });
    const ssrModule = { exports: {} };
    new Function("require", "module", "exports", ssrBundle.outputFiles[0].text)(require, ssrModule, ssrModule.exports);
    const markup = require("react-dom/server").renderToString(require("react").createElement(ssrModule.exports.App));
    await esbuild.build({
      ...sharedBuild,
      entryPoints: [browserEntry],
      outfile: path.join(dir, "fixture.js"),
      platform: "browser",
      format: "iife",
      define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    });
    const globalCss = await require("postcss")([require("@tailwindcss/postcss")({ base: root })]).process(
      fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"),
      { from: path.join(root, "src/app/globals.css") },
    );
    server = http.createServer((request, response) => {
      const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
      if (pathname === "/fixture.js") {
        response.setHeader("Content-Type", "application/javascript");
        response.setHeader("Cache-Control", "public, max-age=600");
        return response.end(fs.readFileSync(path.join(dir, "fixture.js")));
      }
      if (pathname === "/fixture.css") {
        response.setHeader("Content-Type", "text/css");
        return response.end(`${globalCss.css}\n:root{--font-inter:Inter,sans-serif;--font-instrument:"Instrument Serif",serif}body{margin:0;background:#08080a;color:#fff;font-family:var(--font-inter)}`);
      }
      if (pathname === "/site-fonts.css") {
        response.setHeader("Content-Type", "text/css");
        return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css")));
      }
      if (pathname === "/gear") {
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        return response.end('<!doctype html><h1 data-testid="ssr-booking-destination">Gear catalogue</h1>');
      }
      if (pathname === "/") {
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        const options = new URL(request.url, "http://localhost").searchParams;
        const unsupported = options.has("unsupported") ? `<script>window.__unsupportedAttempts=0;HTMLMediaElement.prototype.play=function(){window.__unsupportedAttempts++;return Promise.reject(new DOMException('Unsupported video format','NotSupportedError'));};</script>` : "";
        return response.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DB Cinema Rentals opening film</title><link rel="stylesheet" href="/site-fonts.css"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root">${markup}</div>${unsupported}${options.has("static") ? "" : '<script src="/fixture.js"></script>'}</body></html>`);
      }
      const filename = path.resolve(root, "public", `.${pathname}`);
      if (!filename.startsWith(path.resolve(root, "public") + path.sep) || !fs.existsSync(filename)) {
        response.writeHead(404).end();
        return;
      }
      const stat = fs.statSync(filename);
      const type = filename.endsWith(".mp4") ? "video/mp4" : filename.endsWith(".webm") ? "video/webm" : filename.endsWith(".jpg") ? "image/jpeg" : filename.endsWith(".woff2") ? "font/woff2" : "application/octet-stream";
      response.setHeader("Accept-Ranges", "bytes");
      response.setHeader("Content-Type", type);
      response.setHeader("Cache-Control", "public, max-age=600");
      const range = request.headers.range;
      if (range) {
        const [, startText, endText] = range.match(/bytes=(\d+)-(\d*)/) ?? [];
        const start = Number(startText ?? 0);
        const end = Math.min(Number(endText || stat.size - 1), stat.size - 1);
        response.writeHead(206, { "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1 });
        fs.createReadStream(filename, { start, end }).pipe(response);
        return;
      }
      response.setHeader("Content-Length", stat.size);
      fs.createReadStream(filename).pipe(response);
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-hero-video-chrome-"));
    chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore", detached: true });
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) {
      try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; }
      catch { await wait(100); }
    }
    assert(port, "A temporary Chromium process starts for the isolated hero-video fixture");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect("about:blank");
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    await browser.cmd("Network.enable");
    async function verifyShotRecovery(shotIndex, width, time) {
      const proof = await browser.evaluate(`(async()=>{
        await Promise.all([document.fonts.load('14px Inter'),document.fonts.load('italic 24px "Instrument Serif"')]);
        const button=document.querySelector('[data-testid="hero-video-play"]'),book=document.querySelector('a[href="/gear"]');
        const rect=button.getBoundingClientRect(),bookRect=book.getBoundingClientRect();
        return {title:document.title,path:location.pathname,viewport:innerWidth,label:button.textContent.trim(),
          x:(rect.left+rect.right)/2,y:(rect.top+rect.bottom)/2,height:rect.height,
          ctaHit:book.contains(document.elementFromPoint((bookRect.left+bookRect.right)/2,(bookRect.top+bookRect.bottom)/2)),
          controlFont:getComputedStyle(button).fontFamily,titleFont:getComputedStyle(document.querySelector('.serif-accent')).fontFamily,
          loaded:[...new Set([...document.fonts].filter(font=>font.status==='loaded').map(font=>font.family))]};
      })()`);
      assert(proof.title === "DB Cinema Rentals opening film" && proof.path === "/" && proof.viewport === width && proof.height >= 44 && proof.ctaHit && proof.controlFont.includes("Inter") && proof.titleFont.includes("Instrument Serif") && proof.loaded.includes("Inter") && proof.loaded.includes("Instrument Serif"), JSON.stringify(proof));
      const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-45-hero-shot-retry-${width}.png`, Buffer.from(screenshot.data, "base64"));
      await browser.evaluate(`(()=>{
        const videos=[...document.querySelectorAll('video')];window.__retryShots=[];
        window.setTimeout=window.__heroOriginalTimeout;
        Object.defineProperty(videos[${shotIndex}],'currentTime',{configurable:true,value:${time},writable:true});
        videos.forEach((video,index)=>{video.play=()=>{window.__retryShots.push({index,time:video.currentTime});return new Promise(()=>{});};});
      })()`);
      for (const type of ["mousePressed", "mouseReleased"]) await browser.cmd("Input.dispatchMouseEvent", { x: proof.x, y: proof.y, button: "left", clickCount: 1, type });
      const retried = await browser.evaluate("window.__retryShots");
      assert.deepEqual(retried, [{ index: shotIndex, time }], "Manual recovery retries only the interrupted shot at its current position");
      assert.equal(await browser.evaluate(stillOnTop), true, "Retrying playback cannot expose a stale frame while the browser is starting again");
      await browser.evaluate(`document.querySelector('video').dispatchEvent(new Event('playing'))`);
      assert.equal(await browser.evaluate(stillOnTop), true, "A late playing event from the earlier shot cannot uncover it");
      await browser.evaluate(`document.querySelectorAll('video')[${shotIndex}].dispatchEvent(new Event('playing'))`);
      for (let attempt = 0; attempt < 30 && await browser.evaluate(`getComputedStyle(document.querySelectorAll('video')[${shotIndex}]).opacity!=='1'`); attempt++) await wait(40);
      assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('video')].map(video=>getComputedStyle(video).opacity)`), [0, 1, 2].map(index => index === shotIndex ? "1" : "0"), "Only the recovered shot is visible after its playing event");
      assert.equal(await browser.evaluate(stillOnTop), false, "The dedicated still drops behind the recovered shot");
      console.log(JSON.stringify({ proof, retried }));
    }
    if (process.env.DBC_TEST_OPERA_UA === "1") await browser.cmd("Network.setUserAgentOverride", { userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0" });
    for (const width of [390, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?static=1` });
      for (let attempt = 0; attempt < 80 && !await browser.evaluate(`document.readyState === 'complete'`); attempt++) await wait(40);
      const actions = await browser.evaluate(`(() => ['a[href="/gear"]', 'a[href="/how-it-works"]'].map(selector => {
        const link=document.querySelector(selector);const rect=link?.getBoundingClientRect();const hit=rect&&document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
        return { visible:!!link&&rect.height>0&&[link,link.parentElement,link.parentElement.parentElement].every(item=>Number(getComputedStyle(item).opacity)>0), pointer:!!link&&link.contains(hit) };
      }))()`);
      assert.deepEqual(actions, [{ visible: true, pointer: true }, { visible: true, pointer: true }], `HTML booking actions work before hydration at ${width}px`);
      assert.equal(await browser.evaluate(stillOnTop), true, "Unpainted native video layers cannot cover the server-rendered still");
      assert.equal(await browser.evaluate(`typeof window.__deliverHeroCounts`), "undefined", "Booking controls are being tested without the client bundle");
      const shellShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-hero-static-booking-${width}.png`, Buffer.from(shellShot.data, "base64"));
      const data = await browser.evaluate(`(()=>{const box=document.querySelector('a[href="/gear"]').getBoundingClientRect();return {x:box.x+box.width/2,y:box.y+box.height/2}})()`);
      for (const type of ["mousePressed","mouseReleased"]) await browser.cmd("Input.dispatchMouseEvent", { ...data, button: "left", clickCount: 1, type });
      for (let attempt=0;attempt<80&&!await browser.evaluate(`!!document.querySelector('[data-testid="ssr-booking-destination"]')`);attempt++) await wait(40);
      assert.equal(await browser.evaluate(`location.pathname`), "/gear", "Server-rendered booking link can be followed without any script");
    }
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?unsupported=1` });
    for (let attempt=0;attempt<80&&!await browser.evaluate(`window.__unsupportedAttempts>0`);attempt++) await wait(40);
    assert(await browser.evaluate(`window.__unsupportedAttempts>0`), "The hydrated hero exercised a real play rejection in the fixture");
    await wait(200);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, "An unsupported format does not show a retry that cannot play it");
    assert(await browser.evaluate(`(()=>{const link=document.querySelector('a[href="/gear"]');const r=link.getBoundingClientRect();return link.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})()`), "An unsupported codec leaves the booking link clickable");
    await browser.cmd("Fetch.enable", { patterns: [{ urlPattern: "*intro.mp4", requestStage: "Request" }] });
    let resolveVideoRequest;
    const videoRequest = new Promise(resolve => { resolveVideoRequest = resolve; });
    const removeListener = browser.on(message => {
      if (message.method === "Fetch.requestPaused" && message.params.request.url.endsWith("/intro.mp4")) resolveVideoRequest(message.params);
    });
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    if (process.env.DBC_TEST_OPERA_UA === "1") assert.match(await browser.evaluate("navigator.userAgent"), /\bOPR\/115\.0\.0\.0\b/, "The isolated Chromium fixture actually uses the Opera user-agent override");
    for (let attempt = 0; attempt < 80 && !await browser.evaluate(`document.querySelectorAll('video').length===3`); attempt++) await wait(40);
    const sourceManifest = await browser.evaluate(`([...document.querySelectorAll('video')]).map(video=>[...video.querySelectorAll('source')].map(source=>({src:source.getAttribute('src'),media:source.getAttribute('media'),type:source.getAttribute('type')})))`);
    const expectedSources = ["intro", "intro2", "loop"].map(clip => [
      ["", "(min-width: 769px)"],
      ["-mobile-portrait", "(max-width: 768px) and (orientation: portrait)"],
      ["-mobile", null],
    ].flatMap(([suffix, media]) => [
      { src: `/${clip}${suffix}.mp4`, media, type: 'video/mp4; codecs="avc1"' },
      { src: `/${clip}${suffix}.webm`, media, type: 'video/webm; codecs="vp9"' },
    ]));
    assert.deepEqual(sourceManifest, expectedSources, "Each opening, second and looping film pairs the original AVC source with an appropriately sized VP9 fallback");
    const pausedMedia = await Promise.race([videoRequest, wait(7000).then(() => null)]);
    assert(pausedMedia, "The actual HeroCinematic component requests the full-resolution first segment");
    await wait(1100);
    const readyWithoutVideo = await browser.evaluate(`(()=>{const link=document.querySelector('a[href="/gear"]');const video=document.querySelector('video');return{ctaVisible:!!link&&getComputedStyle(link).opacity==="1"&&getComputedStyle(link).pointerEvents!=="none",readyState:video?.readyState,currentTime:video?.currentTime,poster:video?.poster,playControl:!!document.querySelector('[data-testid="hero-video-play"]')}})()`);
    assert.equal(readyWithoutVideo.ctaVisible, true, "The booking and how-it-works actions become visible even while the hero film is still waiting on the network");
    assert(readyWithoutVideo.readyState < 2 && readyWithoutVideo.currentTime === 0, "The first video frame remains blocked during this network simulation");
    assert.equal(await browser.evaluate(stillOnTop), true, "The held first request keeps the undecoded layer behind the loaded still");
    assert(readyWithoutVideo.poster.endsWith("/intro-poster.jpg"), "A full-resolution poster remains behind the stalled video");
    const mediaSupport = await browser.evaluate(`(()=>{const video=document.querySelector('video');return{codec:video.canPlayType('video/mp4; codecs="avc1.640032"'),source:video.currentSrc}})()`);
    assert(mediaSupport.codec, "Chromium can decode the H.264 High Profile source used for Opera's Chromium playback path");
    assert(mediaSupport.source.endsWith("/intro.mp4"), "Desktop selects the full-resolution first segment");
    const initialShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-startup-network-wait.png", Buffer.from(initialShot.data, "base64"));
    await wait(2100);
    const fallback = await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`);
    assert.equal(fallback, false, "A slow but pending video request does not falsely present autoplay as blocked");
    await browser.cmd("Network.emulateNetworkConditions", { offline: false, latency: 1200, downloadThroughput: 48 * 1024, uploadThroughput: 32 * 1024, connectionType: "cellular3g" });
    await browser.evaluate(`(()=>{window.__heroPlaybackStarted=false;document.querySelector('video').addEventListener('playing',()=>window.__heroPlaybackStarted=true,{once:true})})()`);
    await browser.cmd("Fetch.continueRequest", { requestId: pausedMedia.requestId });
    removeListener();
    await browser.cmd("Fetch.disable");
    await wait(5100);
    const slowNetworkState = await browser.evaluate(`(()=>{const video=document.querySelector('video'),link=document.querySelector('a[href="/gear"]');return{started:window.__heroPlaybackStarted,button:!!document.querySelector('[data-testid="hero-video-play"]'),time:video?.currentTime??-1,source:video?.currentSrc,poster:video?.poster,cta:link&&getComputedStyle(link).opacity}})()`);
    assert(slowNetworkState.source.endsWith("/intro.mp4"), "A slow network does not switch desktop to a lower-resolution rendition");
    assert.equal(slowNetworkState.cta, "1", "Booking actions stay visible during sustained 3G playback startup");
    assert(slowNetworkState.poster.endsWith("/intro-poster.jpg"), "The full-resolution still remains available while 3G video data arrives");
    if (!slowNetworkState.started) assert.equal(slowNetworkState.button, true, "A still-unstarted film gets a fallback only after the tolerant startup window");
    const slowNetworkShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-startup-slow-network.png", Buffer.from(slowNetworkShot.data, "base64"));
    await browser.cmd("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1, connectionType: "none" });
    for (let attempt = 0; attempt < 80 && !await browser.evaluate("window.__heroPlaybackStarted"); attempt++) await wait(100);
    await wait(1200);
    const recoveredState = await browser.evaluate(`(()=>({started:window.__heroPlaybackStarted,button:!!document.querySelector('[data-testid="hero-video-play"]'),phase:document.querySelectorAll('video')[0]?.currentTime??-1,cta:getComputedStyle(document.querySelector('a[href="/gear"]')).opacity,videoOpacity:getComputedStyle(document.querySelector('video')).opacity}))()`);
    assert.equal(recoveredState.started, true, "The film recovers and starts automatically when the network returns");
    assert(recoveredState.phase > 0.5, "The film continues beyond its initial decoded frame after the network recovers");
    assert.equal(recoveredState.cta, "1", "The visible CTA stays available after video recovery");
    assert.equal(recoveredState.button, false, "The manual fallback clears when video playback succeeds");
    assert.equal(recoveredState.videoOpacity, "1", "The playable first video becomes visible when it recovers");
    assert.equal(await browser.evaluate(stillOnTop), false, "Recovered playback appears in front of the still");
    await browser.evaluate(`window.__firstVideoBeforeCounts=document.querySelector('video');window.__deliverHeroCounts()`);
    for (let attempt=0;attempt<75&&!await browser.evaluate(`document.querySelector('[data-testid="hero-gear-callouts"]')?.textContent.includes('12+ bodies')`);attempt++) await wait(40);
    assert(await browser.evaluate(`document.querySelector('[data-testid="hero-gear-callouts"]').textContent.includes('12+ bodies')&&window.__firstVideoBeforeCounts===document.querySelector('video')`), "Late category counts join the opening overlay without replacing the playing video");
    await browser.evaluate(`document.querySelectorAll('video')[1].dispatchEvent(new Event('error'))`);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, "An error from the preloading next clip must not interrupt the currently playing first clip");
    await browser.evaluate(`(()=>{const next=document.querySelectorAll('video')[1];Object.defineProperty(next,'paused',{configurable:true,get:()=>false});Object.defineProperty(next,'readyState',{configurable:true,get:()=>HTMLMediaElement.HAVE_CURRENT_DATA});next.dispatchEvent(new Event('waiting'))})()`);
    await wait(2900);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, "A buffering event from a preloading clip cannot interrupt the current shot");
    const recoveryShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-startup-recovery.png", Buffer.from(recoveryShot.data, "base64"));
    await browser.evaluate(`(()=>{const video=document.querySelector('video');Object.defineProperty(video,'readyState',{configurable:true,get:()=>HTMLMediaElement.HAVE_CURRENT_DATA});video.dispatchEvent(new Event('waiting'))})()`);
    await wait(2900);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), true, "A sustained buffer underrun surfaces the same non-blocking manual-play fallback");
    assert.equal(await browser.evaluate(stillOnTop), true, "A stalled native video cannot hide the dedicated still");
    const stallShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-stall-fallback.png", Buffer.from(stallShot.data, "base64"));
    await browser.evaluate(`document.querySelector('video').dispatchEvent(new Event('playing'))`);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, "A resumed playing event clears the buffering fallback");
    await browser.cmd("Network.clearBrowserCache");
    await browser.cmd("Network.setCacheDisabled", { cacheDisabled: true });
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await browser.cmd("Fetch.enable", { patterns: [{ urlPattern: "*intro-mobile-portrait.mp4", requestStage: "Request" }] });
    let resolveMobileVideoRequest;
    const mobileVideoRequest = new Promise(resolve => { resolveMobileVideoRequest = resolve; });
    const removeMobileListener = browser.on(message => {
      if (message.method === "Fetch.requestPaused" && message.params.request.url.endsWith("/intro-mobile-portrait.mp4")) resolveMobileVideoRequest(message.params);
    });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?mobile=1` });
    const pausedMobileMedia = await Promise.race([mobileVideoRequest, wait(7000).then(() => null)]);
    assert(pausedMobileMedia, "Portrait phones request the full-height 750 px hero rendition");
    await wait(1000);
    const mobileState = await browser.evaluate(`(()=>{const video=document.querySelector('video');const link=document.querySelector('a[href="/gear"]');return{source:video?.currentSrc,ctaVisible:!!link&&getComputedStyle(link).opacity==="1",readyState:video?.readyState,currentTime:video?.currentTime}})()`);
    assert(mobileState.source.endsWith("/intro-mobile-portrait.mp4"), "Portrait phones do not fall back to the 480p landscape segment");
    assert.equal(mobileState.ctaVisible, true, "Mobile booking actions remain visible independently of video startup");
    assert(mobileState.readyState < 2 && mobileState.currentTime === 0, "The mobile test is exercising the blocked first-frame state");
    assert.equal(await browser.evaluate(stillOnTop), true, "Portrait startup also keeps the loaded still in front of the blocked video");
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, "Portrait video startup remains unobtrusive during its initial network wait");
    const mobileShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-startup-mobile.png", Buffer.from(mobileShot.data, "base64"));
    await wait(7200);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), true, "The mobile hero also exposes manual playback when autoplay never gets a frame");
    removeMobileListener();
    await browser.cmd("Fetch.continueRequest", { requestId: pausedMobileMedia.requestId });
    await browser.cmd("Fetch.disable");
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 768, height: 1024, deviceScaleFactor: 2, mobile: true });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?tablet-portrait=1` });
    for (let attempt = 0; attempt < 80 && !await browser.evaluate(`document.querySelector('video')?.currentSrc.endsWith('/intro-mobile-portrait.mp4')`); attempt++) await wait(40);
    const tabletPortraitState = await browser.evaluate(`(()=>({portrait:window.matchMedia('(max-width: 768px) and (orientation: portrait)').matches,source:document.querySelector('video')?.currentSrc}))()`);
    assert.equal(tabletPortraitState.portrait, true, "A 768px portrait viewport matches the portrait rendition instead of the compact landscape fallback");
    assert(tabletPortraitState.source.endsWith("/intro-mobile-portrait.mp4"), "The 768px portrait viewport selects the 750px portrait rendition");
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 740, height: 360, deviceScaleFactor: 1, mobile: true });
    const landscapeRequests = [];
    const removeLandscapeListener = browser.on(message => {
      if (message.method === "Network.requestWillBeSent" && message.params.request.url.endsWith(".mp4")) {
        landscapeRequests.push({ loaderId: message.params.loaderId, file: new URL(message.params.request.url).pathname });
      }
    });
    const landscapeNavigation = await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?landscape-quality=1` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate(`document.querySelector('video')?.currentTime > 0`); attempt++) await wait(50);
    const landscapeState = await browser.evaluate(`(()=>{const videos=[...document.querySelectorAll('video')];const [video]=videos;return{sources:videos.map(item=>new URL(item.currentSrc).pathname),width:video.videoWidth,height:video.videoHeight,time:video.currentTime,preload:video.preload,fit:getComputedStyle(video).objectFit,position:getComputedStyle(video).objectPosition}})()`);
    removeLandscapeListener();
    const landscapeFiles = landscapeRequests.filter(request => request.loaderId === landscapeNavigation.loaderId).map(request => request.file);
    const expectedLandscape = ["/intro-mobile.mp4", "/intro2-mobile.mp4", "/loop-mobile.mp4"];
    assert.deepEqual(landscapeState.sources, expectedLandscape, "Narrow landscape uses one consistent mobile rendition for all three shots");
    assert.equal(landscapeState.preload, "auto");
    assert(landscapeFiles.includes(expectedLandscape[0]), "Narrow landscape preloads the same compact opening that plays");
    assert(landscapeFiles.every(file => expectedLandscape.includes(file)), "Narrow landscape never requests a desktop or portrait encode");
    assert(landscapeState.width === 854 && landscapeState.height === 480 && landscapeState.time > 0, "Narrow landscape decodes and plays the 854×480 opening");
    assert.equal(landscapeState.fit, "cover");assert.equal(landscapeState.position, "50% 50%", "The compact source preserves centered cover framing");
    const landscapeShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-startup-landscape.png", Buffer.from(landscapeShot.data, "base64"));
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?second-transition=1` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate(`document.querySelector('video')?.currentTime > 0`); attempt++) await wait(50);
    await browser.evaluate(`(()=>{const videos=[...document.querySelectorAll('video')];videos.forEach(video=>video.pause());const original=window.__heroOriginalTimeout=window.setTimeout;window.setTimeout=(callback,delay,...args)=>original(callback,delay===8000?50:delay,...args);window.__secondPlayAttempts=0;videos[1].play=()=>{window.__secondPlayAttempts++;return new Promise(()=>{})};videos[2].play=()=>new Promise(()=>{});videos[0].dispatchEvent(new Event('playing'));videos[0].dispatchEvent(new Event('ended'));videos[0].dispatchEvent(new Event('ended'));videos[0].dispatchEvent(new Event('playing'));})()`);
    assert.equal(await browser.evaluate(`window.__secondPlayAttempts`), 1, "A repeated ended event from the previous shot cannot restart the next handoff");
    await wait(150);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), true, "A late playing event from the previous shot cannot hide a stalled handoff to the second shot");
    await verifyShotRecovery(1, 390, 0);
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?loop-transition=1` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate(`document.querySelector('video')?.currentTime > 0`); attempt++) await wait(50);
    await browser.evaluate(`(()=>{const videos=[...document.querySelectorAll('video')];videos.forEach(video=>video.pause());const original=window.__heroOriginalTimeout=window.setTimeout;window.setTimeout=(callback,delay,...args)=>original(callback,delay===8000?50:delay,...args);videos[1].play=()=>new Promise(()=>{});videos[2].play=()=>new Promise(()=>{});videos[0].dispatchEvent(new Event('ended'));videos[1].dispatchEvent(new Event('playing'));videos[1].dispatchEvent(new Event('ended'));videos[1].dispatchEvent(new Event('playing'));})()`);
    await wait(150);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), true, "A stalled handoff to the looping shot also exposes the fallback");
    assert.equal(await browser.evaluate(stillOnTop), true, "A stalled handoff uses the same dedicated still");
    await verifyShotRecovery(2, 1440, 1.25);
    console.log(`PASS HeroCinematic startup, slow-network recovery, source-selection, and matching-resolution media checks; assets=${JSON.stringify(assetMetadata)}; throttled=${JSON.stringify(slowNetworkState)}; c1 time=${recoveredState.phase.toFixed(2)}s. Screenshots: /tmp/dbc-hero-video-startup-network-wait.png, /tmp/dbc-hero-video-startup-slow-network.png, /tmp/dbc-hero-video-startup-recovery.png, /tmp/dbc-hero-video-stall-fallback.png, /tmp/dbc-hero-video-startup-mobile.png`);
  } finally {
    browser?.close();
    if (chrome?.exitCode === null) {
      try { process.kill(-chrome.pid, "SIGTERM"); } catch { chrome.kill("SIGTERM"); }
      await Promise.race([new Promise(resolve => chrome.once("exit", resolve)), wait(2000)]);
    }
    if (server) await new Promise(resolve => server.close(resolve));
    if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
