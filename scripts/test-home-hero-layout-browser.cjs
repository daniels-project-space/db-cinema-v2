const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const postcss = require("postcss");

const root = path.resolve(__dirname, "..");
const browserSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", browserSource.slice(0, browserSource.indexOf("const { ConvexHttpClient")) + "\nreturn connect;")(require);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function removeWithRetry(directory) {
  for (let attempt = 0; attempt < 8; attempt++) {
    try { fs.rmSync(directory, { recursive: true, force: true }); return; }
    catch (error) {
      if (!["ENOTEMPTY", "EBUSY", "EPERM"].includes(error?.code) || attempt === 7) throw error;
      await delay(150 * (attempt + 1));
    }
  }
}

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-home-hero-layout-"));
  const mocks = {
    name: "home-hero-layout-fixture",
    setup(build) {
      build.onResolve({ filter: /^(next\/link|@\/lib\/filmMedia|@\/components\/GafferCall|@\/components\/icons|@\/components\/Timecode)$/ }, args => ({ path: args.path, namespace: "hero-fixture" }));
      build.onLoad({ filter: /.*/, namespace: "hero-fixture" }, args => {
        const modules = {
          "next/link": `import React from "react";export default function Link({href,children,...props}){return React.createElement("a",{href,...props},children)}`,
          "@/lib/filmMedia": `export const AVC_MP4_VIDEO_TYPE="video/mp4";export const VP9_WEBM_VIDEO_TYPE="video/webm"`,
          "@/components/GafferCall": `import React from "react";export function GafferCall({className="",label="Call us"}){return React.createElement("button",{type:"button",className:"gaffer-call "+className,"data-testid":"hero-gaffer-call"},label)}`,
          "@/components/icons": `import React from "react";const make=(d)=>function Icon(props){return React.createElement("svg",{viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",...props},React.createElement("path",{d}))};export const IconArrowRight=make("M5 12h14m-6-6 6 6-6 6");export const IconStar=make("M12 2l3 7h7l-5.5 4.5 2 8L12 17l-6.5 4.5 2-8L2 9h7z")`,
          "@/components/Timecode": `import React from "react";export function Timecode({className=""}){return React.createElement("span",{className},"00:00:00:00")}`,
        };
        return { loader: "jsx", resolveDir: root, contents: modules[args.path] };
      });
    },
  };
  await esbuild.build({
    entryPoints: [path.join(__dirname, "fixtures/home-hero-layout.tsx")],
    outfile: path.join(directory, "fixture.js"),
    bundle: true,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    tsconfig: path.join(root, "tsconfig.json"),
    plugins: [mocks],
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  });

  const cssPath = path.join(root, "src/app/globals.css");
  const css = await postcss([require("@tailwindcss/postcss")({ base: root })]).process(fs.readFileSync(cssPath, "utf8"), { from: cssPath });
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>html{scroll-behavior:auto}body{margin:0;background:#08080a;color:white}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>';
  const posterResponses = [];
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/fixture.js") { response.setHeader("Content-Type", "application/javascript"); return response.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
    if (url.pathname === "/fixture.css") { response.setHeader("Content-Type", "text/css"); return response.end(css.css); }
    if (/\.(mp4|webm)$/.test(url.pathname)) { response.writeHead(204); return response.end(); }
    if (/\/(?:intro|intro2|loop)-poster\.jpg$/.test(url.pathname)) {
      const file = path.join(root, "public", path.basename(url.pathname));
      posterResponses.push({ path: url.pathname, exists: fs.existsSync(file), bytes: fs.existsSync(file) ? fs.statSync(file).size : 0 });
      response.setHeader("Content-Type", "image/jpeg");
      response.setHeader("Content-Length", fs.statSync(file).size);
      return fs.createReadStream(file).pipe(response);
    }
    response.setHeader("Content-Type", "text/html");
    response.end(html);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const chromeDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-home-hero-chrome-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: chromeDir, binary: process.env.DBC_CHROME_PATH || "/opt/google/chrome/chrome" })).chrome;
  let browser;
  const navigateToFreshDocument = async url => {
    const previousTimeOrigin = await browser.evaluate("performance.timeOrigin");
    await browser.cmd("Page.navigate", { url });
    for (let attempt = 0; attempt < 120; attempt++) {
      const state = await browser.evaluate("({ timeOrigin: performance.timeOrigin, readyState: document.readyState })");
      if (state.timeOrigin !== previousTimeOrigin && state.readyState === "complete") return;
      await delay(25);
    }
    throw new Error(`Hero fixture navigation did not commit a fresh document: ${url}`);
  };
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { port = global.__dbcLaunch0.port; break; }
      catch { await delay(100); }
    }
    assert(port, "Chrome starts for the local home hero layout fixture");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect();
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    await browser.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });

    const viewports = [[320, 640], [390, 844], [768, 600], [768, 900], [1024, 600], [1024, 768], [1280, 380], [1440, 900], [1440, 1920]];
    for (const [width, height] of viewports) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 2 : 1, mobile: width < 768 });
      const url = `http://127.0.0.1:${server.address().port}/`;
      await navigateToFreshDocument(url);
      for (let attempt = 0; attempt < 120 && !(await browser.evaluate(`!!document.querySelector('[data-testid="hero-review-link"]') && !!document.querySelector('[data-testid="viewfinder-location-label"]')`)); attempt++) await delay(50);
      for (let attempt = 0; attempt < 80 && !(await browser.evaluate(`(() => { const poster=document.querySelector('[data-testid="hero-static-poster"]'); return !!poster && poster.complete && poster.naturalWidth > 0; })()`)); attempt++) await delay(50);
      await delay(100);

      const layout = await browser.evaluate(`(() => {
        const hero=document.querySelector('[data-testid="home-hero"]');
        const review=hero.querySelector('[data-testid="hero-review-link"]');
        let actions=review;
        while(actions && getComputedStyle(actions).position!=="absolute") actions=actions.parentElement;
        const location=hero.querySelector('[data-testid="viewfinder-location-label"]');
        const iso=hero.querySelector('[data-testid="viewfinder-iso-label"]');
        const brand=hero.querySelector('.home-hero-brand-strip');
        const brandText=brand?.querySelector('.marquee');
        const play=hero.querySelector('[data-testid="hero-video-play"]');
        const poster=hero.querySelector('[data-testid="hero-static-poster"]');
        const introVideo=hero.querySelector('[data-testid="hero-video-intro"]');
        const matchingSource=[...introVideo.querySelectorAll('source')].find(source=>(!source.media||matchMedia(source.media).matches)&&introVideo.canPlayType(source.type));
        const marquee=hero.querySelector('.marquee');
        const box=e=>{const r=e.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
        const overlap=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
        const locationBox=box(location),isoBox=box(iso),actionBox=box(actions),reviewBox=box(review),marqueeBox=box(marquee),playBox=play?box(play):null,brandTextBox=brandText?box(brandText):null;
        const brandTextRange=brandText?document.createRange():null;
        if(brandTextRange)brandTextRange.selectNodeContents(brandText);
        const brandGlyphRect=brandTextRange?.getBoundingClientRect();
        const brandGlyphBox=brandGlyphRect?{left:brandGlyphRect.left,right:brandGlyphRect.right,top:brandGlyphRect.top,bottom:brandGlyphRect.bottom,width:brandGlyphRect.width,height:brandGlyphRect.height}:null;
        const posterResources = poster ? performance.getEntriesByName(poster.currentSrc).map(entry => ({ duration: entry.duration, transferSize: entry.transferSize, responseStart: entry.responseStart })) : [];
        return {viewport:{width:innerWidth,height:innerHeight},hero:box(hero),actions:actionBox,review:reviewBox,play:playBox,hasManualPlayPrompt:!!play,selectedIntroSource:matchingSource?.getAttribute('src'),posterSrc:poster?.currentSrc,posterComplete:poster?.complete,posterNaturalWidth:poster?.naturalWidth,posterResources,posterLoaded:!!poster&&poster.complete&&poster.naturalWidth>0,posterVisible:!!poster&&getComputedStyle(poster).display!=='none'&&poster.getBoundingClientRect().width>0,location:locationBox,iso:isoBox,brand:brand?box(brand):null,brandText:brandTextBox,brandGlyphBox,brandTextVisible:!!brandText&&getComputedStyle(brandText).display!=='none'&&brandGlyphBox.top>=0&&brandGlyphBox.bottom<=innerHeight-8,locationVisible:getComputedStyle(location).display!=='none',isoVisible:getComputedStyle(iso).display!=='none',hudVisible:getComputedStyle(location.parentElement).display!=='none',reviewText:review.textContent.trim(),reviewScrollWidth:review.scrollWidth,reviewClientWidth:review.clientWidth,reviewHitsMarquee:overlap(reviewBox,marqueeBox),actionsHitLocation:overlap(actionBox,locationBox),actionsHitIso:overlap(actionBox,isoBox),actionsHitPlay:playBox?overlap(actionBox,playBox):false,horizontalOverflow:document.documentElement.scrollWidth>document.documentElement.clientWidth};
      })()`);

      assert(layout.actions.width > 0 && layout.reviewText.includes("1,300+ renter reviews"), `Hero controls and the compact rating link render at ${width}×${height}: ${JSON.stringify(layout)}`);
      assert.equal(layout.horizontalOverflow, false, `The hero has no horizontal page overflow at ${width}×${height}`);
      if (width === 768 && height === 600) assert(layout.hero.height >= width * 9 / 16 - 1, `The landscape video frame is not unnecessarily cropped at ${width}×${height}: ${JSON.stringify(layout.hero)}`);
      assert(layout.reviewScrollWidth <= layout.reviewClientWidth + 1, `The review line is not clipped at ${width}×${height}`);
      assert.equal(layout.reviewHitsMarquee, false, `The review link clears the brand strip at ${width}×${height}`);
      assert.equal(layout.actionsHitLocation, false, `Hero controls clear the location label at ${width}×${height}`);
      assert.equal(layout.actionsHitIso, false, `Hero controls clear the ISO label at ${width}×${height}`);
      assert.equal(layout.actionsHitPlay, false, `Hero controls clear the video play control at ${width}×${height}`);
      assert(layout.brandTextVisible, `The bottom brand strip remains fully inside the hero at ${width}×${height}: ${JSON.stringify(layout.brandGlyphBox)}`);
      assert.equal(layout.hasManualPlayPrompt, false, `The hero never asks for manual video playback at ${width}×${height}`);
      const expectedIntroSource = width >= 1024 && width > height ? "/intro.mp4" : height > width ? "/intro-mobile-portrait.mp4" : "/intro-mobile.mp4";
      assert.equal(layout.selectedIntroSource, expectedIntroSource, `The hero selects the right-sized intro rendition at ${width}×${height}`);
      assert(layout.posterLoaded && layout.posterVisible, `The real static hero poster remains available when motion is reduced at ${width}×${height}: ${JSON.stringify({ ...layout, posterResponses })}`);
      if (width < 640) assert.equal(layout.hudVisible, false, `The viewfinder HUD stays hidden on mobile at ${width}×${height}`);
      if (width >= 1024 && height > 700) assert(layout.locationVisible && layout.isoVisible, `Both lower viewfinder tags render on a full-height desktop at ${width}×${height}`);
      if (height <= 700 && width >= 1024) assert.equal(layout.locationVisible || layout.isoVisible, false, `The lower viewfinder labels yield space to the actions on short viewports at ${width}×${height}`);

      const categories = await browser.evaluate(`(() => {
        const callouts = document.querySelector('[data-testid="hero-gear-callouts"]');
        const labelNames = ['CAMERAS', 'LENSES', 'LIGHTING', 'AUDIO'];
        const labels = [...callouts.querySelectorAll('text')].filter(node => labelNames.includes(node.textContent.trim()));
        return { display: getComputedStyle(callouts).display, labels: labels.map(node => node.textContent.trim()),
          mobileReplacement: !!document.querySelector('[data-testid="hero-mobile-callouts"], [data-testid="hero-mobile-category-nav"]') };
      })()`);
      assert.equal(categories.display !== "none", width >= 1280 && height > 700, `Category callouts are reserved for wide, full-height desktop geometry at ${width}×${height}`);
      if (width >= 1280 && height > 700) {
        assert.deepEqual(categories.labels, ["CAMERAS", "LENSES", "LIGHTING", "AUDIO"], `Desktop retains the four category labels at ${width}×${height}`);
      }
      if (width < 768) assert.equal(categories.mobileReplacement, false, `Mobile has no substitute hero category overlay at ${width}×${height}`);

      if (width === 320 || width === 390 || width === 768 || width === 1280 || width === 1024 || width === 1440) {
        const shot = await browser.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbc-home-hero-${width}x${height}.png`, Buffer.from(shot.data, "base64"));
      }
    }

    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/`);
    for (let attempt = 0; attempt < 120 && !(await browser.evaluate(`!!document.querySelector('[data-testid="hero-review-link"]')`)); attempt++) await delay(50);
    await browser.evaluate(`document.querySelector('[data-testid="hero-review-link"]').click()`);
    await delay(50);
    const jump = await browser.evaluate(`({hash:location.hash,heading:document.querySelector('#reviews h2')?.textContent.trim(),top:document.querySelector('#reviews').getBoundingClientRect().top,scrollY:scrollY,viewportHeight:innerHeight})`);
    assert.equal(jump.hash, "#reviews", "The hero’s rating summary navigates to the review section");
    assert.equal(jump.heading, "Renter reviews", "The review jump lands on the real review section, not a missing anchor");
    assert(jump.scrollY > 0 && jump.top >= 0 && jump.top < jump.viewportHeight, `The review section scrolls into view: ${JSON.stringify(jump)}`);

    process.stdout.write("PASS home hero browser layout: review jump works; text and controls remain unclipped; no lower tag overlap at mobile, tablet, desktop, and short desktop heights.\n");
  } finally {
    browser?.close();
    chrome.kill("SIGTERM");
    await new Promise(resolve => server.close(resolve));
    await removeWithRetry(directory);
    await removeWithRetry(chromeDir);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
