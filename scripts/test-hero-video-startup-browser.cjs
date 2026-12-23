const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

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
  const expected = { desktop: [1920, 1080], portrait: [750, 1080], landscape: [1280, 720] };
  const assets = {};
  let fidelityFailure = null;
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
    if (!(score >= 0.992)) fidelityFailure = `The first portrait retains source detail (SSIM ${score}; expected >= 0.992)`;
    assert(fs.statSync(path.join(root, "public/intro-mobile-portrait.mp4")).size <= 3_500_000, "The portrait rendition stays bounded for mobile connections");
    const openingWebm = path.join(root, "public/intro-mobile-portrait.webm");
    const webmFidelity = spawnSync("ffmpeg", ["-hide_banner", "-i", openingWebm, "-i", path.join(root, "public/intro.mp4"), "-filter_complex", "[1:v]crop=750:1080:(iw-750)/2:0,settb=AVTB,setpts=N/(24*TB)[ref];[0:v]settb=AVTB,setpts=N/(24*TB)[out];[out][ref]ssim", "-f", "null", "-"], { encoding: "utf8" });
    assert.equal(webmFidelity.status, 0, `ffmpeg compares the frame-aligned VP9 opening: ${webmFidelity.stderr}`);
    const webmScore = Number(webmFidelity.stderr.match(/All:([\d.]+)/)?.[1]);
    assert(webmScore >= 0.9905, `The first portrait fallback retains the opening detail (frame-aligned SSIM ${webmScore})`);
    assert(fs.statSync(openingWebm).size <= fs.statSync(path.join(root, "public/intro-mobile-portrait.mp4")).size, "The VP9 fallback remains smaller than the primary portrait");
    const landscapeFidelity = spawnSync("ffmpeg", ["-hide_banner", "-i", path.join(root, "public/intro-mobile.mp4"), "-i", path.join(root, "public/intro.mp4"), "-filter_complex", "[1:v]scale=1280:720:flags=lanczos[ref];[0:v][ref]ssim", "-f", "null", "-"], { encoding: "utf8" });
    assert.equal(landscapeFidelity.status, 0, `ffmpeg compares the first landscape shot: ${landscapeFidelity.stderr}`);
    const landscapeScore = Number(landscapeFidelity.stderr.match(/All:([\d.]+)/)?.[1]);
    assert(landscapeScore >= 0.98, `The first landscape keeps detail from its 1080p master (SSIM ${landscapeScore})`);
    assert(fs.statSync(path.join(root, "public/intro-mobile.mp4")).size <= 1_600_000, "The sharper landscape opening remains bounded for mobile connections");
  }
  return { assets, fidelityFailure };
}

async function main() {
  const { assets: assetMetadata, fidelityFailure } = verifyHeroRenditionAssets();
  if (fidelityFailure) console.error(`FAIL asset fidelity: ${fidelityFailure}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-hero-video-"));
  const entry = path.join(dir, "fixture.tsx");
  fs.writeFileSync(entry, `import React,{useEffect,useState} from "react";import{HeroCinematic}from${JSON.stringify(path.join(root, "src/components/HeroCinematic.tsx"))};import{HeroCategoryCounts}from${JSON.stringify(path.join(root, "src/components/HeroCategoryCounts.tsx"))};export function App(){const[ready,setReady]=useState(false);useEffect(()=>{window.__deliverHeroCounts=()=>setReady(true)},[]);return <main className="relative overflow-hidden bg-[#08080a] sm:min-h-[max(54svh,min(56.25vw,75svh))] lg:min-h-[calc(100vh-93px)]"><HeroCinematic categoryCallouts={ready?<HeroCategoryCounts categories={[{name:"Cameras",count:12}]}/>:null} rating={{ratingValue:4.73,reviewCountLabel:"1300+"}}/></main>}`);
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
      if (pathname === "/intro-poster.jpg" && request.headers.referer?.includes("poster-error=1")) {
        response.writeHead(404).end();
        return;
      }
      if (!filename.startsWith(path.resolve(root, "public") + path.sep) || !fs.existsSync(filename)) {
        response.writeHead(404).end();
        return;
      }
      const stat = fs.statSync(filename);
      const type = filename.endsWith(".mp4") ? "video/mp4" : filename.endsWith(".webm") ? "video/webm" : filename.endsWith(".jpg") ? "image/jpeg" : filename.endsWith(".webp") ? "image/webp" : filename.endsWith(".woff2") ? "font/woff2" : "application/octet-stream";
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
    chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) {
      try { port = global.__dbcLaunch0.port; }
      catch { await wait(100); }
    }
    assert(port, "A temporary Chromium process starts for the isolated hero-video fixture");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect("about:blank");
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    await browser.cmd("Network.enable");
    async function verifyAutomaticShotRetry(shotIndex, width, time) {
      const proof = await browser.evaluate(`(async()=>{
        await Promise.all([document.fonts.load('14px Inter'),document.fonts.load('italic 24px "Instrument Serif"')]);
        const book=document.querySelector('a[href="/gear"]'),bookRect=book.getBoundingClientRect();
        return {title:document.title,path:location.pathname,viewport:innerWidth,
          playControl:!!document.querySelector('[data-testid="hero-video-play"]'),
          ctaHit:book.contains(document.elementFromPoint((bookRect.left+bookRect.right)/2,(bookRect.top+bookRect.bottom)/2)),
          titleFont:getComputedStyle(document.querySelector('.serif-accent')).fontFamily,
          loaded:[...new Set([...document.fonts].filter(font=>font.status==='loaded').map(font=>font.family))]};
      })()`);
      assert(proof.title === "DB Cinema Rentals opening film" && proof.path === "/" && proof.viewport === width && !proof.playControl && proof.ctaHit && proof.titleFont.includes("Instrument Serif") && proof.loaded.includes("Inter") && proof.loaded.includes("Instrument Serif"), JSON.stringify(proof));
      const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-hero-automatic-shot-retry-${width}.png`, Buffer.from(screenshot.data, "base64"));
      await browser.evaluate(`(()=>{
        const videos=[...document.querySelectorAll('video')];window.__retryShots=[];
        window.__allowHeroRetry=false;
        Object.defineProperty(videos[${shotIndex}],'currentTime',{configurable:true,value:${time},writable:true});
        videos.forEach((video,index)=>{video.play=()=>{
          window.__retryShots.push({index,time:video.currentTime});
          if(index!==${shotIndex})return new Promise(()=>{});
          if(!window.__allowHeroRetry)return Promise.reject(new DOMException('Autoplay temporarily blocked','NotAllowedError'));
          video.dispatchEvent(new Event('playing'));
          return Promise.resolve();
        };});
        if(${shotIndex}===1){
          videos[0].dispatchEvent(new Event('playing'));
          videos[0].dispatchEvent(new Event('ended'));
          videos[0].dispatchEvent(new Event('ended'));
          videos[0].dispatchEvent(new Event('playing'));
        }else{
          videos[1].play=()=>{videos[1].dispatchEvent(new Event('playing'));return Promise.resolve()};
          videos[0].dispatchEvent(new Event('playing'));
          videos[0].dispatchEvent(new Event('ended'));
          videos[1].dispatchEvent(new Event('ended'));
          videos[1].dispatchEvent(new Event('playing'));
        }
      })()`);
      for (let attempt=0;attempt<30&&await browser.evaluate(`window.__retryShots.filter(attempt=>attempt.index===${shotIndex}).length<2`);attempt++) await wait(40);
      const blocked = await browser.evaluate(`(()=>{const book=document.querySelector('a[href="/gear"]'),r=book.getBoundingClientRect();return{attempts:window.__retryShots,playControl:!!document.querySelector('[data-testid="hero-video-play"]'),book:getComputedStyle(book).opacity,bookHit:book.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()`);
      assert(blocked.attempts.filter(attempt=>attempt.index===shotIndex).length>=2, "A rejected later-shot autoplay is retried automatically without a gesture");
      assert.equal(blocked.playControl, false, "A blocked shot never exposes a manual Play the film control");
      assert.equal(blocked.book, "1", "Booking remains available while a later shot is blocked");
      assert.equal(blocked.bookHit, true, "The booking link remains clickable while a later shot is blocked");
      assert.equal(await browser.evaluate(stillOnTop), true, "A blocked handoff keeps the dedicated poster above the video layers");
      await browser.evaluate(`(()=>{window.__allowHeroRetry=true;document.dispatchEvent(new Event('visibilitychange'))})()`);
      for (let attempt=0;attempt<30&&await browser.evaluate(`getComputedStyle(document.querySelectorAll('video')[${shotIndex}]).opacity!=='1'`);attempt++) await wait(40);
      const retried = await browser.evaluate("window.__retryShots");
      assert(retried.length>=3&&retried.at(-1).index===shotIndex&&retried.at(-1).time===time, "The active shot retries automatically on visibility and keeps its playback position");
      assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, "Successful autoplay recovery stays free of manual playback UI");
      assert.equal(await browser.evaluate(stillOnTop), false, "A successful retry brings the active shot above the poster");
      await browser.evaluate(`document.querySelector('video').dispatchEvent(new Event('playing'))`);
      assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('video')].map(video=>getComputedStyle(video).opacity)`), [0, 1, 2].map(index => index === shotIndex ? "1" : "0"), "A late playing event from an earlier shot cannot replace the active shot");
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
    assert.equal(await browser.evaluate(stillOnTop), true, "An unsupported format leaves the poster visible above the unusable video");
    assert(await browser.evaluate(`(()=>{const link=document.querySelector('a[href="/gear"]');const r=link.getBoundingClientRect();return link.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})()`), "An unsupported codec leaves the booking link clickable");
    const heroOrigin = `http://127.0.0.1:${server.address().port}`;
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.cmd("Page.navigate", { url: `${heroOrigin}/` });
    for (let attempt=0;attempt<100&&!await browser.evaluate(`document.querySelector('video')?.currentTime>0.1`);attempt++) await wait(50);
    assert(await browser.evaluate(`document.querySelector('video')?.currentTime>0.1`), "The current clip is playing before the terminal network failure");
    await browser.evaluate(`(() => {
      const clips=[...document.querySelectorAll('video')];
      const state=window.heroRecovery={online:false,failed:new WeakMap(),loads:[0,0,0],sources:[]};
      Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>state.online});
      clips.forEach((clip,index)=>{
        const load=clip.load.bind(clip), error=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'error').get;
        Object.defineProperty(clip,'error',{configurable:true,get:()=>state.failed.get(clip)??error.call(clip)});
        clip.load=()=>{state.loads[index]++;state.sources.push(clip.currentSrc);state.failed.delete(clip);load();};
      });
      state.fail=(index,code)=>{const clip=clips[index];state.failed.set(clip,{code});clip.dispatchEvent(new Event('error'));};
      state.fail(1,MediaError.MEDIA_ERR_NETWORK);
    })()`);
    assert.equal(await browser.evaluate(stillOnTop), false, "A network error on a preloading clip leaves the actual active clip visible");
    await browser.evaluate(`window.heroRecovery.fail(0, MediaError.MEDIA_ERR_NETWORK)`);
    for (let attempt=0;attempt<30&&!await browser.evaluate(stillOnTop);attempt++) await wait(30);
    assert.equal(await browser.evaluate(stillOnTop), true, "The booking poster is visible after a terminal network error");
    await wait(750);
    assert.deepEqual(await browser.evaluate("window.heroRecovery.loads"), [0,0,0], "The offline clip does not reload while disconnected");
    await browser.cmd("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    for (let attempt=0;attempt<30&&!await browser.evaluate(`matchMedia('(prefers-reduced-motion: reduce)').matches`);attempt++) await wait(30);
    await browser.evaluate(`window.heroRecovery.online=true;window.dispatchEvent(new Event('online'))`);
    assert.deepEqual(await browser.evaluate("window.heroRecovery.loads"), [0,0,0], "Reconnecting cannot restart the film while reduced motion is enabled");
    await browser.cmd("Emulation.setEmulatedMedia",{features:[]});
    for (let attempt=0;attempt<100&&await browser.evaluate(stillOnTop);attempt++) await wait(50);
    assert.equal(await browser.evaluate(stillOnTop), false, "The same clip resumes after motion is permitted and the network is online");
    assert.deepEqual(await browser.evaluate("window.heroRecovery.loads"), [1,0,0], "Only the failed active clip is reloaded");
    assert.deepEqual(await browser.evaluate(`window.heroRecovery.sources.map(source=>new URL(source).pathname)`), ["/intro.mp4"], "Recovery keeps the selected full-size film source");
    await browser.evaluate(`window.heroRecovery.fail(0, MediaError.MEDIA_ERR_NETWORK);window.dispatchEvent(new Event('online'))`);
    for (let attempt=0;attempt<80&&(await browser.evaluate("window.heroRecovery.loads[0]"))<2;attempt++) await wait(50);
    assert.deepEqual(await browser.evaluate("window.heroRecovery.loads"), [2,0,0], "A second transient network failure can recover without a page reload");
    await browser.evaluate(`window.heroRecovery.fail(0, MediaError.MEDIA_ERR_NETWORK);window.dispatchEvent(new Event('online'))`);
    for (let attempt=0;attempt<80&&(await browser.evaluate("window.heroRecovery.loads[0]"))<3;attempt++) await wait(50);
    assert.deepEqual(await browser.evaluate("window.heroRecovery.loads"), [3,0,0], "The third media reload is bounded to the active shot");
    await browser.evaluate(`window.heroRecovery.fail(0, MediaError.MEDIA_ERR_NETWORK);window.dispatchEvent(new Event('online'))`);
    await wait(850);
    assert.deepEqual(await browser.evaluate("window.heroRecovery.loads"), [3,0,0], "Repeated terminal errors stop after the recovery budget");
    assert.equal(await browser.evaluate(stillOnTop), true, "The fallback remains visible after the retry budget is used");
    await browser.evaluate(`window.heroRecovery.online=false;window.dispatchEvent(new Event('offline'));window.heroRecovery.online=true;window.dispatchEvent(new Event('online'))`);
    for (let attempt=0;attempt<80&&(await browser.evaluate("window.heroRecovery.loads[0]"))<4;attempt++) await wait(50);
    assert.deepEqual(await browser.evaluate("window.heroRecovery.loads"), [4,0,0], "A genuine reconnection restores the recovery budget");
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`),false,"Network recovery never requires a manual Play action");
    await browser.cmd("Page.navigate", { url: `${heroOrigin}/?decode-recovery=1` });
    for (let attempt=0;attempt<100&&!await browser.evaluate(`document.querySelector('video')?.currentTime>0.1`);attempt++) await wait(50);
    await browser.evaluate(`(() => {
      const video=document.querySelector('video'), original=video.currentSrc;
      const state=window.decodeRecovery={original,loads:0,failed:true};
      const load=video.load.bind(video), error=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'error').get;
      Object.defineProperty(video,'error',{configurable:true,get:()=>state.failed?{code:MediaError.MEDIA_ERR_DECODE}:error.call(video)});
      video.load=()=>{state.loads++;state.failed=false;load();};
      video.dispatchEvent(new Event('error'));
    })()`);
    for (let attempt=0;attempt<100&&!await browser.evaluate(`(() => {
      const video=document.querySelector('video'), state=window.decodeRecovery;
      return state?.loads===1&&video.currentSrc&&video.currentSrc!==state.original&&video.currentTime>0.1;
    })()`);attempt++) await wait(50);
    assert(await browser.evaluate(`(() => {
      const video=document.querySelector('video'), state=window.decodeRecovery;
      return state?.loads===1&&video.currentSrc!==state.original&&video.currentTime>0.1&&
        [...video.querySelectorAll('source')].filter(source=>source.media==='not all').length===1;
    })()`), "A decode failure automatically plays the alternate format once");
    // The following startup probe must not reuse the film we just played.
    await browser.cmd("Network.clearBrowserCache");
    await browser.cmd("Network.setCacheDisabled", { cacheDisabled: true });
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
      ["", "(min-width: 1024px) and (orientation: landscape)"],
      ["-mobile", null],
    ].flatMap(([suffix, media]) => [
      { src: `/${clip}${suffix}.mp4`, media, type: 'video/mp4; codecs="avc1"' },
      { src: `/${clip}${suffix}.webm`, media, type: 'video/webm; codecs="vp9"' },
    ]));
    assert.deepEqual(sourceManifest, expectedSources, "Each opening, second and looping film pairs the original AVC source with an appropriately sized VP9 fallback");
    const pausedMedia = await Promise.race([videoRequest, wait(7000).then(() => null)]);
    assert(pausedMedia, "The actual HeroCinematic component requests the full-resolution first segment");
    await wait(1100);
    const readyWithoutVideo = await browser.evaluate(`(()=>{const link=document.querySelector('a[href="/gear"]'),r=link.getBoundingClientRect();const video=document.querySelector('video');return{ctaVisible:!!link&&getComputedStyle(link).opacity==="1"&&getComputedStyle(link).pointerEvents!=="none",ctaHit:link.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),readyState:video?.readyState,currentTime:video?.currentTime,poster:document.querySelector('[data-testid="hero-static-poster"]')?.currentSrc,playControl:!!document.querySelector('[data-testid="hero-video-play"]')}})()`);
    assert.equal(readyWithoutVideo.ctaVisible, true, "The booking and how-it-works actions become visible even while the hero film is still waiting on the network");
    assert.equal(readyWithoutVideo.ctaHit, true, "The booking link remains clickable while the first frame is blocked");
    assert(readyWithoutVideo.readyState < 2 && readyWithoutVideo.currentTime === 0, "The first video frame remains blocked during this network simulation");
    assert.equal(await browser.evaluate(stillOnTop), true, "The held first request keeps the undecoded layer behind the loaded still");
    assert(readyWithoutVideo.poster.endsWith("/intro-poster.jpg"), "A full-resolution poster remains behind the stalled video");
    const mediaSupport = await browser.evaluate(`(()=>{const video=document.querySelector('video');return{codec:video.canPlayType('video/mp4; codecs="avc1.640032"'),source:video.currentSrc}})()`);
    assert(mediaSupport.codec, "Chromium can decode the H.264 High Profile source used for Opera's Chromium playback path");
    assert(mediaSupport.source.endsWith("/intro.mp4"), "Desktop selects the full-resolution first segment");
    const initialShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-startup-network-wait.png", Buffer.from(initialShot.data, "base64"));
    // Cross the startup watchdog while the first request is still in flight.
    // A slow connection must not abort the pending play or require a gesture.
    await wait(8500);
    const pendingAfterWatchdog = await browser.evaluate(`(()=>{const video=document.querySelector('video');return {paused:video.paused,time:video.currentTime,error:video.error?.code??null}})()`);
    assert.deepEqual(pendingAfterWatchdog, {paused:false,time:0,error:null}, "The startup watchdog leaves the pending first play and download intact");
    const manualPlayControl = await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`);
    assert.equal(manualPlayControl, false, "A slow but pending video request never presents a manual playback control");
    await browser.cmd("Network.emulateNetworkConditions", { offline: false, latency: 1200, downloadThroughput: 48 * 1024, uploadThroughput: 32 * 1024, connectionType: "cellular3g" });
    await browser.evaluate(`(()=>{window.__heroPlaybackStarted=false;document.querySelector('video').addEventListener('playing',()=>window.__heroPlaybackStarted=true,{once:true})})()`);
    await browser.cmd("Fetch.continueRequest", { requestId: pausedMedia.requestId });
    removeListener();
    await browser.cmd("Fetch.disable");
    await wait(5100);
    const slowNetworkState = await browser.evaluate(`(()=>{const video=document.querySelector('video'),link=document.querySelector('a[href="/gear"]'),r=link.getBoundingClientRect();return{started:window.__heroPlaybackStarted,playControl:!!document.querySelector('[data-testid="hero-video-play"]'),time:video?.currentTime??-1,source:video?.currentSrc,poster:document.querySelector('[data-testid="hero-static-poster"]')?.currentSrc,cta:link&&getComputedStyle(link).opacity,ctaHit:link.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()`);
    assert(slowNetworkState.source.endsWith("/intro.mp4"), "A slow network does not switch desktop to a lower-resolution rendition");
    assert.equal(slowNetworkState.cta, "1", "Booking actions stay visible during sustained 3G playback startup");
    assert.equal(slowNetworkState.ctaHit, true, "Booking actions remain clickable during sustained 3G playback startup");
    assert(slowNetworkState.poster.endsWith("/intro-poster.jpg"), "The full-resolution still remains available while 3G video data arrives");
    assert.equal(slowNetworkState.playControl, false, "A still-unstarted film keeps the poster and never adds a manual-play prompt");
    const slowNetworkShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-startup-slow-network.png", Buffer.from(slowNetworkShot.data, "base64"));
    await browser.cmd("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1, connectionType: "none" });
    for (let attempt = 0; attempt < 80 && !await browser.evaluate("window.__heroPlaybackStarted"); attempt++) await wait(100);
    await wait(1200);
    const recoveredState = await browser.evaluate(`(()=>({started:window.__heroPlaybackStarted,playControl:!!document.querySelector('[data-testid="hero-video-play"]'),phase:document.querySelectorAll('video')[0]?.currentTime??-1,cta:getComputedStyle(document.querySelector('a[href="/gear"]')).opacity,videoOpacity:getComputedStyle(document.querySelector('video')).opacity}))()`);
    assert.equal(recoveredState.started, true, "The film recovers and starts automatically when the network returns");
    assert(recoveredState.phase > 0.5, "The film continues beyond its initial decoded frame after the network recovers");
    assert.equal(recoveredState.cta, "1", "The visible CTA stays available after video recovery");
    assert.equal(recoveredState.playControl, false, "Autoplay recovery never exposes a manual-play prompt");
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
    await browser.evaluate(`(()=>{const video=document.querySelector('video');window.__syntheticStallStart=video.currentTime;Object.defineProperty(video,'readyState',{configurable:true,get:()=>HTMLMediaElement.HAVE_CURRENT_DATA});video.play=()=>Promise.reject(new DOMException('Playback still buffering','NotAllowedError'));video.dispatchEvent(new Event('waiting'))})()`);
    await wait(2900);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, "A sustained buffer underrun keeps the poster without a manual-play prompt");
    const syntheticStallState = await browser.evaluate(`(()=>{const video=document.querySelector('video');return{paused:video.paused,advanced:video.currentTime-window.__syntheticStallStart,opacity:getComputedStyle(video).opacity}})()`);
    if (syntheticStallState.paused || syntheticStallState.advanced <= 0.1) {
      assert.equal(await browser.evaluate(stillOnTop), true, "A video that actually stalls falls back to the dedicated still");
    } else {
      assert.equal(syntheticStallState.opacity, "1", "A synthetic waiting event does not cover a video that continues playing");
    }
    const stallShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-stall-fallback.png", Buffer.from(stallShot.data, "base64"));
    await browser.evaluate(`document.querySelector('video').dispatchEvent(new Event('playing'))`);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, "A resumed playing event does not introduce manual playback UI");
    await browser.cmd("Network.clearBrowserCache");
    await browser.cmd("Network.setCacheDisabled", { cacheDisabled: true });
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await browser.cmd("Fetch.enable", { patterns: [{ urlPattern: "*intro-mobile.mp4", requestStage: "Request" }] });
    let resolveMobileVideoRequest;
    const mobileVideoRequest = new Promise(resolve => { resolveMobileVideoRequest = resolve; });
    const removeMobileListener = browser.on(message => {
      if (message.method === "Fetch.requestPaused" && message.params.request.url.endsWith("/intro-mobile.mp4")) resolveMobileVideoRequest(message.params);
    });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?mobile=1` });
    const pausedMobileMedia = await Promise.race([mobileVideoRequest, wait(7000).then(() => null)]);
    assert(pausedMobileMedia, "Portrait phones request the full-width landscape rendition");
    await wait(1000);
    const mobileState = await browser.evaluate(`(()=>{const video=document.querySelector('video');const link=document.querySelector('a[href="/gear"]');const r=link.getBoundingClientRect();return{source:video?.currentSrc,ctaVisible:!!link&&getComputedStyle(link).opacity==="1",ctaHit:link.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),readyState:video?.readyState,currentTime:video?.currentTime}})()`);
    assert(mobileState.source.endsWith("/intro-mobile.mp4"), "Portrait phones use the full-width composition");
    assert.equal(mobileState.ctaVisible, true, "Mobile booking actions remain visible independently of video startup");
    assert.equal(mobileState.ctaHit, true, "Mobile booking links remain clickable while the mobile video is blocked");
    const mobileFrame = await browser.evaluate(`(() => {
      const frame=document.querySelector('[data-testid="hero-media-frame"]').getBoundingClientRect();
      const actions=document.querySelector('.hero-actions-stack').getBoundingClientRect();
      const video=document.querySelector('video').getBoundingClientRect();
      return {ratio:frame.width/frame.height, width:frame.width, videoWidth:video.width,
        videoHeight:video.height, frameHeight:frame.height, actionsBelow:actions.top>=frame.bottom-1};
    })()`);
    assert(Math.abs(mobileFrame.ratio-16/9)<0.02 && mobileFrame.actionsBelow &&
      mobileFrame.videoWidth===mobileFrame.width && Math.abs(mobileFrame.videoHeight-mobileFrame.frameHeight)<1,
      `Phone film preserves its complete 16:9 composition with controls below: ${JSON.stringify(mobileFrame)}`);
    assert(mobileState.readyState < 2 && mobileState.currentTime === 0, "The mobile test is exercising the blocked first-frame state");
    assert.equal(await browser.evaluate(stillOnTop), true, "Mobile startup also keeps the loaded still in front of the blocked video");
    const portraitPoster = await browser.evaluate(`(() => {
      const image=document.querySelector('[data-testid="hero-static-poster"]');
      return {file:new URL(image.currentSrc).pathname,frame:[image.naturalWidth,image.naturalHeight]};
    })()`);
    assert.deepEqual(portraitPoster,{file:"/intro-poster.jpg",frame:[1920,1080]});
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, "Mobile video startup remains unobtrusive during its initial network wait");
    const mobileShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-startup-mobile.png", Buffer.from(mobileShot.data, "base64"));
    await wait(7200);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, "The mobile hero keeps the poster and booking links without prompting for manual playback");
    removeMobileListener();
    await browser.cmd("Fetch.continueRequest", { requestId: pausedMobileMedia.requestId });
    await browser.cmd("Fetch.disable");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate(`document.querySelector('video')?.currentTime > 0.5`); attempt++) await wait(100);
    const mobilePlaybackState = await browser.evaluate(`(()=>{const video=document.querySelector('video');return{time:video?.currentTime??-1,opacity:getComputedStyle(video).opacity,playControl:!!document.querySelector('[data-testid="hero-video-play"]')}})()`);
    assert(mobilePlaybackState.time > 0.5, "Mobile video starts automatically as soon as the held network request resumes");
    assert.equal(mobilePlaybackState.opacity, "1", "Automatically resumed portrait playback is visible above the poster");
    assert.equal(mobilePlaybackState.playControl, false, "Portrait playback never asks the renter to press play");
    const mobilePlaybackShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-playing-mobile.png", Buffer.from(mobilePlaybackShot.data, "base64"));
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 768, height: 1024, deviceScaleFactor: 2, mobile: true });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?tablet-portrait=1` });
    for (let attempt = 0; attempt < 80 && !await browser.evaluate(`document.querySelector('video')?.currentSrc.endsWith('/intro-mobile.mp4')`); attempt++) await wait(40);
    const tabletPortraitState = await browser.evaluate(`(()=>({portrait:window.matchMedia('(max-width: 768px) and (orientation: portrait)').matches,source:document.querySelector('video')?.currentSrc}))()`);
    assert.equal(tabletPortraitState.portrait, true, "A portrait viewport matches the landscape rendition");
    assert(tabletPortraitState.source.endsWith("/intro-mobile.mp4"), "The 768px portrait viewport selects the full-width rendition");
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
    assert(landscapeState.width === 1280 && landscapeState.height === 720 && landscapeState.time > 0, "Narrow landscape decodes and plays the sharper 1280×720 opening");
    assert.equal(landscapeState.fit, "cover");assert.equal(landscapeState.position, "50% 50%", "The compact source preserves centered cover framing");
    const landscapeShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync("/tmp/dbc-hero-video-startup-landscape.png", Buffer.from(landscapeShot.data, "base64"));
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?second-transition=1` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate(`document.querySelector('video')?.currentTime > 0`); attempt++) await wait(50);
    await verifyAutomaticShotRetry(1, 390, 0);
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?portrait-crossfade=1` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate(`document.querySelector('video')?.currentTime > .5`); attempt++) await wait(50);
    const coverage = await browser.evaluate(`new Promise(resolve => {
      const [outgoing, incoming] = document.querySelectorAll('video');
      const samples = [];
      const start = performance.now();
      outgoing.currentTime = outgoing.duration - .18;
      function record() {
        const from = Number(getComputedStyle(outgoing).opacity), to = Number(getComputedStyle(incoming).opacity);
        if (to > .08 && to < .92) samples.push({ from, to });
        if ((to === 1 && from === 0) || performance.now() - start > 4500) {
          resolve({ samples, settled: to === 1 && from === 0, incomingTime: incoming.currentTime });
        } else requestAnimationFrame(record);
      }
      requestAnimationFrame(record);
    })`);
    assert(coverage.settled && coverage.incomingTime > 0 && coverage.samples.length >= 2
      && coverage.samples.every(sample => sample.from === 1),
    `The incoming shot fades over the opaque outgoing frame without flashing the opening still: ${JSON.stringify(coverage)}`);
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?loop-transition=1` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate(`document.querySelector('video')?.currentTime > 0`); attempt++) await wait(50);
    await verifyAutomaticShotRetry(2, 1440, 1.25);
    await browser.cmd("Page.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await browser.cmd("Fetch.enable", { patterns: [{ urlPattern: "*intro-mobile.mp4", requestStage: "Request" }] });
    let blockedPrimary = 0;
    const removePrimaryFailure = browser.on(message => {
      if (message.method !== "Fetch.requestPaused") return;
      blockedPrimary += 1;
      void browser.cmd("Fetch.failRequest", { requestId: message.params.requestId, errorReason: "Failed" }).catch(() => {});
    });
    try {
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?mobile-fallback=1` });
      for (let attempt = 0; attempt < 120 && !await browser.evaluate(`(() => {const video=document.querySelector('[data-testid="hero-video-intro"]');return video?.currentSrc.endsWith('/intro-mobile.webm')&&video.currentTime>0.5})()`); attempt++) await wait(100);
      const fallback = await browser.evaluate(`(() => {
        const video=document.querySelector('[data-testid="hero-video-intro"]');
        return {source:new URL(video.currentSrc).pathname,frame:[video.videoWidth,video.videoHeight],playing:!video.paused&&video.currentTime>0.5,playPrompt:!!document.querySelector('[data-testid="hero-video-play"]')};
      })()`);
      assert(blockedPrimary > 0, "The fixture failed the primary mobile request");
      assert.deepEqual(fallback, { source: "/intro-mobile.webm", frame: [1280,720], playing: true, playPrompt: false });
      const beforeRotation = await browser.evaluate(`document.querySelector('[data-testid="hero-video-intro"]').currentTime`);
      await browser.cmd("Page.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
      for (let attempt = 0; attempt < 30 && !await browser.evaluate(`document.querySelector('[data-testid="hero-video-intro"]').currentTime > ${beforeRotation}`); attempt++) await wait(50);
      await browser.evaluate(`document.querySelector('a[href="/gear"]').scrollIntoView({block:'center',behavior:'instant'})`);
      const rotated = await browser.evaluate(`(() => {
        const video=document.querySelector('[data-testid="hero-video-intro"]');
        const link=document.querySelector('a[href="/gear"]');
        const box=link.getBoundingClientRect();
        return {landscape:matchMedia('(orientation: landscape)').matches,time:video.currentTime,playing:!video.paused,
          ctaHit:link.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)),
          playPrompt:!!document.querySelector('[data-testid="hero-video-play"]')};
      })()`);
      assert(rotated.landscape && rotated.playing && rotated.time > beforeRotation && rotated.ctaHit && !rotated.playPrompt,
        `Rotation keeps the open shot playing and the booking link tappable: ${JSON.stringify(rotated)}`);
    } finally {
      removePrimaryFailure();
      await browser.cmd("Fetch.disable");
    }
    await browser.cmd("Page.setDeviceMetricsOverride", { width:1024, height:1280, deviceScaleFactor:1, mobile:true });
    await browser.cmd("Network.clearBrowserCache");
    await browser.cmd("Page.navigate", { url:`http://127.0.0.1:${server.address().port}/?poster-budget=1` });
    for (let attempt=0;attempt<80&&!await browser.evaluate(`(() => {
      const still=document.querySelector('[data-testid="hero-static-poster"]');
      const film=document.querySelector('[data-testid="hero-video-intro"]');
      return still?.naturalWidth>0&&film?.currentTime>.2;
    })()`);attempt++) await wait(50);
    const posterRequests = await browser.evaluate(`performance.getEntriesByType('resource')
      .map(entry => new URL(entry.name).pathname)
      .filter(path => /poster/.test(path))`);
    assert.deepEqual(posterRequests, ["/intro-poster.jpg"], "A cold phone load fetches only the full-composition hero still during the opening film");
    await browser.cmd("Page.navigate", { url:`http://127.0.0.1:${server.address().port}/?poster-error=1` });
    for (let attempt=0;attempt<80&&!await browser.evaluate(`(() => {
      const poster=document.querySelector('[data-testid="hero-static-poster"]');
      return poster?.classList.contains('hidden');
    })()`);attempt++) await wait(50);
    assert(await browser.evaluate(`(() => {
      const poster=document.querySelector('[data-testid="hero-static-poster"]');
      return poster?.classList.contains('hidden')&&!!document.querySelector('[data-testid="hero-poster-backdrop"]');
    })()`), "A failed hero still leaves the background and booking actions available");
    for (const [width, height] of [[320,740],[390,844],[430,932],[768,1024],[1024,1280],[1280,900]]) {
      await browser.cmd("Page.setDeviceMetricsOverride", { width, height, deviceScaleFactor:1, mobile:width<600 });
      await browser.cmd("Page.navigate", { url:`http://127.0.0.1:${server.address().port}/?static=1&frame=${width}` });
      for (let attempt=0;attempt<120&&!await browser.evaluate(`location.search === '?static=1&frame=${width}' && document.readyState === 'complete' && !!document.querySelector('[data-testid="hero-media-frame"]') && getComputedStyle(document.querySelector('[data-testid="hero-media-frame"]')).position === '${width>=1024&&width>=height ? "absolute" : "relative"}'`);attempt++) await wait(40);
      const frame=await browser.evaluate(`(()=>{
        const media=document.querySelector('[data-testid="hero-media-frame"]'), actions=document.querySelector('.hero-actions-stack');
        const m=media.getBoundingClientRect(), a=actions.getBoundingClientRect();
        return {ratio:m.width/m.height,width:m.width,bottom:m.bottom,actionTop:a.top,scrollWidth:document.documentElement.scrollWidth,position:getComputedStyle(media).position};
      })()`);
      assert(frame.scrollWidth<=width+1 && frame.width<=width+1, `Hero remains inside the viewport at ${width}px: ${JSON.stringify(frame)}`);
      if(width<1024||height>width) assert(Math.abs(frame.ratio-16/9)<0.02&&frame.actionTop>=frame.bottom-1,
        `Portrait and compact layouts show the full film above the controls at ${width}×${height}: ${JSON.stringify(frame)}`);
      else assert.equal(frame.position,"absolute","Wide desktop retains the cinematic overlay");
    }
    console.log(`PASS HeroCinematic startup, slow-network recovery, source-selection, and matching-resolution media checks; assets=${JSON.stringify(assetMetadata)}; throttled=${JSON.stringify(slowNetworkState)}; c1 time=${recoveredState.phase.toFixed(2)}s. Screenshots: /tmp/dbc-hero-video-startup-network-wait.png, /tmp/dbc-hero-video-startup-slow-network.png, /tmp/dbc-hero-video-startup-recovery.png, /tmp/dbc-hero-video-stall-fallback.png, /tmp/dbc-hero-video-startup-mobile.png`);
    if (fidelityFailure) throw new Error(`Hero browser checks passed, but the asset fidelity guard failed: ${fidelityFailure}`);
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
