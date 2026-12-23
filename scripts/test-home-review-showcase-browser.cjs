const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const { transform: minifyCss } = require("lightningcss");
const postcss = require("postcss");

const root = path.resolve(__dirname, "..");
const browserSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", browserSource.slice(0, browserSource.indexOf("const { ConvexHttpClient")) + "\nreturn connect;")(require);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitForCondition(check, label, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch {}
    await delay(25);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
async function navigateToFreshDocument(browser, url) {
  const previousTimeOrigin = await browser.evaluate("performance.timeOrigin").catch(() => null);
  await browser.cmd("Page.navigate", { url });
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      const documentState = await browser.evaluate("({ readyState: document.readyState, timeOrigin: performance.timeOrigin, href: location.href })");
      if (documentState.readyState === "complete" && documentState.href === url && documentState.timeOrigin !== previousTimeOrigin) return;
    } catch {}
    await delay(25);
  }
  throw new Error(`Navigation did not reach a fresh loaded document: ${url}`);
}
async function removeChromeProfileWithRetry(directory) {
  const retryableCodes = new Set(["ENOTEMPTY", "EBUSY", "EPERM"]);
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      fs.rmSync(directory, { recursive: true, force: true });
      return;
    } catch (error) {
      if (!retryableCodes.has(error?.code) || attempt === 7) throw error;
      await delay(150 * (attempt + 1));
    }
  }
}

(async () => {
  const siteHeader = fs.readFileSync(path.join(root, "src/components/SiteHeader.tsx"), "utf8");
  const homePage = fs.readFileSync(path.join(root, "src/app/page.tsx"), "utf8");
  const hyggloTile = fs.readFileSync(path.join(root, "src/components/HyggloProfileTile.tsx"), "utf8");
  const hero = fs.readFileSync(path.join(root, "src/components/HeroCinematic.tsx"), "utf8");
  assert.doesNotMatch(siteHeader, /href:\s*["']\/#reviews["'][^\n]*label:\s*["']Reviews["']/, "Reviews are not duplicated into the top navigation");
  assert.match(hero, /href="\/#reviews"[\s\S]*?data-testid="hero-review-link"[\s\S]*?aria-label=\{`Rated \$\{rating\.ratingValue\.toFixed\(2\)\} out of 5 from \$\{rating\.reviewCountLabel\} renter reviews; read all reviews`\}[\s\S]*?data-testid="hero-review-summary"[\s\S]*?rating\.reviewCountLabel/, "The hero restores the precise rating-and-review-count link to the existing review section");
  const bookingCta = hero.indexOf("Book rental gear");
  const heroReviewLink = hero.indexOf('data-testid="hero-review-link"');
  assert(bookingCta >= 0 && heroReviewLink > bookingCta, "The short review line stays below the booking controls in the hero");
  assert.doesNotMatch(hero.match(/data-testid="hero-review-link"[\s\S]*?<\/Link>/)?.[0] ?? "", /min-h-11|rounded-full/, "The hero review link stays a simple text line, not a large tile");
  const catalogue = homePage.indexOf("<HomeCategoryGrid categories={categories} />");
  const reviewSection = homePage.indexOf('id="reviews"');
  const reviewCarousel = homePage.indexOf("<ReviewCarousel", reviewSection);
  const stats = homePage.indexOf("<HomeStats", reviewSection);
  const filmFund = homePage.indexOf("<FilmFundInvite", reviewSection);
  const hyggloProfile = homePage.indexOf("<HyggloProfileTile", reviewSection);
  assert(catalogue >= 0 && reviewSection > catalogue, "The full reviews section remains below the catalogue");
  assert(reviewSection >= 0 && reviewCarousel > reviewSection && stats > reviewCarousel, "The rating and review totals remain after the reviews carousel");
  assert(filmFund > stats && hyggloProfile > filmFund && homePage.indexOf("<HomeClosingAperture", hyggloProfile) > hyggloProfile, "Film Fund stays before the dedicated Hygglo profile tile, with the closing gear CTA last");
  assert.match(homePage, /const rating = \{ ratingValue: 4\.73, reviewCount: 1300, reviewCountLabel: "1,300\+" \}/, "The public profile rating and renter-review total use the approved figures");
  assert.match(homePage, /const publicItemCount = 175/);
  assert.match(homePage, /<HomeStats ratingValue=\{rating\.ratingValue\} reviewCount=\{rating\.reviewCount\} itemCount=\{publicItemCount\} \/>/, "The homepage count-up uses the approved 175-item figure, independent of catalogue category counts");
  assert(hyggloTile.includes('href={profileUrl}') && hyggloTile.includes('const profileUrl = "https://hygglo.com/uk/users/dbcinemarentals"'), "The bottom tile links to the public Hygglo profile where renters can read its reviews");
  assert(hyggloTile.includes("We also rent through Hygglo") && /Browse Hygglo\s*<svg/.test(hyggloTile) && hyggloTile.includes("reviewCountLabel"), "The tile clearly says DB Cinema also rents on Hygglo and shows the approved review count");

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-home-review-showcase-"));
  const mocks = {
    name: "home-review-showcase-fixture",
    setup(build) {
      build.onResolve({ filter: /^(next\/(image|link)|convex\/react|@cvx\/_generated\/api)$/ }, args => ({ path: args.path, namespace: "home-review-fixture" }));
      build.onResolve({ filter: /^@\/components\/icons$/ }, () => ({ path: "icons", namespace: "home-review-fixture" }));
      build.onLoad({ filter: /.*/, namespace: "home-review-fixture" }, args => {
        const modules = {
          "next/image": `import React from "react";export default function Image({fill,sizes,style,...props}){return React.createElement("img",{...props,style:fill?{position:"absolute",inset:0,width:"100%",height:"100%",objectFit:"cover",...style}:style})}`,
          "next/link": `import React from "react";export default function Link({href,children,...props}){return React.createElement("a",{href,...props},children)}`,
          "convex/react": `import{useSyncExternalStore}from"react";const subscribe=fn=>{window.addEventListener("fixture-reviews",fn);return()=>window.removeEventListener("fixture-reviews",fn)};export function useQuery(){return useSyncExternalStore(subscribe,()=>globalThis.__nativeReviews)}`,
          "@cvx/_generated/api": `export const api={reviews:{listNativePublished:"reviews:listNativePublished"}}`,
          icons: `import React from "react";const make=(glyph)=>function Icon(props){return React.createElement("svg",{viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",...props},React.createElement("path",{d:glyph}))};export const IconStar=make("M12 2l3 7h7l-5.5 4.5 2 8L12 17l-6.5 4.5 2-8L2 9h7z");export const IconChevronLeft=make("M15 18l-6-6 6-6");export const IconChevronRight=make("M9 18l6-6-6-6")`,
        };
        return { loader: "jsx", resolveDir: root, contents: modules[args.path] };
      });
    },
  };
  await esbuild.build({ entryPoints: [path.join(__dirname, "fixtures/home-review-showcase.tsx")], outfile: path.join(directory, "fixture.js"), bundle: true, platform: "browser", format: "iife", jsx: "automatic", tsconfig: path.join(root, "tsconfig.json"), plugins: [mocks], define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" } });
  const globalsPath = path.join(root, "src/app/globals.css");
  const globalsCss = fs.readFileSync(globalsPath, "utf8");
  const panelRule = globalsCss.match(/\.hygglo-trust-review-panel\s*\{[^}]+\}/)?.[0];
  assert(panelRule, "The review panel defines the frosted glass surface");
  const nativeCarousel = fs.readFileSync(path.join(root, "src/components/ReviewCarousel.tsx"), "utf8");
  assert.match(nativeCarousel, /setInterval\(\(\) => \{ if \(document\.visibilityState === "visible"\)/, "The native renter carousel auto-advances while the page is visible");
  assert.doesNotMatch(nativeCarousel, /onMouseEnter|onPointerEnter|pauseReviews/i, "The native renter carousel does not stop or expose a pause control on hover");
  const minifiedPanel = minifyCss({ filename: globalsPath, code: Buffer.from(panelRule), minify: true }).code.toString();
  assert.match(minifiedPanel, /[;{]backdrop-filter:blur\(/, "The production CSS minifier preserves standard backdrop blur for the review panel");
  const css = await postcss([require("@tailwindcss/postcss")({ base: root })]).process(globalsCss, { from: globalsPath });
  const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#08080a;color:white}</style></head><body><div id="root"></div><script>if(new URLSearchParams(location.search).get("view")==="320"){const original=requestAnimationFrame,seen=new WeakSet();window.requestAnimationFrame=callback=>original(time=>{const first=!seen.has(callback);seen.add(callback);callback(first?time-100:time)});window.__negativeCounts=[];new MutationObserver(()=>{document.querySelectorAll(\'[aria-label="Rental and review figures"] [aria-hidden="true"]\').forEach(node=>{if(node.textContent.includes("-"))window.__negativeCounts.push(node.textContent)})}).observe(document.getElementById("root"),{subtree:true,childList:true,characterData:true})}</script><script>{const nativeInterval=window.setInterval.bind(window),fast=new URLSearchParams(location.search).get("fastReviewRotation")==="1";window.setInterval=(callback,delay,...args)=>nativeInterval(callback,delay===12000&&fast?250:delay===4000&&!fast?60000:delay,...args)}</script><script src="/fixture.js"></script></body></html>';
  const image = path.join(root, "public/images/home/maintained-cinema-gear-20261028.webp");
  let brokenPhotoRequests = 0;
  let brokenNativePhotoRequests = 0;
  const server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") { response.setHeader("Content-Type", "application/javascript"); return response.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
    if (request.url === "/fixture.css") { response.setHeader("Content-Type", "text/css"); return response.end(css.css); }
    if (request.url === "/images/home/maintained-cinema-gear-20261028.webp") { response.setHeader("Content-Type", "image/webp"); return fs.createReadStream(image).pipe(response); }
    const requestUrl = new URL(request.url, "http://localhost");
    if (requestUrl.pathname === "/broken-review-photo.jpg") {
      brokenPhotoRequests++;
      if (requestUrl.searchParams.get("source") === "native") brokenNativePhotoRequests++;
      response.writeHead(404);
      return response.end("Synthetic missing review photo");
    }
    response.setHeader("Content-Type", "text/html"); response.end(html);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const chromeDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-home-review-chrome-"));
  let launched;
  let browser;
  try {
    launched = await launchHeadlessChrome({ directory: chromeDir });
    const port = launched.port;
    assert(port, "Chrome starts for the local visual fixture");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect();
    const browserErrors = [];
    const requestUrls = new Map();
    browser.on(event => {
      if (event.method === "Network.requestWillBeSent") requestUrls.set(event.params.requestId, event.params.request.url);
      if (event.method === "Runtime.exceptionThrown") browserErrors.push(event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text);
      if (event.method === "Network.loadingFailed") browserErrors.push(`Network: ${event.params.errorText} ${requestUrls.get(event.params.requestId) ?? "unknown"}`);
    });
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    await browser.cmd("Network.enable");
    await browser.cmd("Network.setCacheDisabled", { cacheDisabled: true });
    await browser.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    if (process.env.DBC_REVIEW_PAGINATION_ONLY === "1") {
      for (const [width, count] of [[320, 3], [320, 5], [768, 8]]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
        await navigateToFreshDocument(browser, `http://127.0.0.1:${server.address().port}/`);
        await waitForCondition(() => browser.evaluate(`!!document.querySelector('[data-testid="review-carousel"]')`), "native review carousel");
        await browser.evaluate(`window.__nativeReviews=window.__nativeReviews.slice(0,${count});window.dispatchEvent(new Event('fixture-reviews'))`);
        await delay(80);
        await browser.evaluate(`document.querySelector('[data-testid="review-carousel"]').scrollIntoView({block:'center',behavior:'instant'})`);
        fs.writeFileSync(`/tmp/dbc-native-review-pagination-${width}-${count}.png`,Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        const state=await browser.evaluate(`(()=>{const root=document.querySelector('[data-testid="review-carousel"]'),dots=[...root.querySelectorAll('button[aria-label^="Page "]')];return {dots:dots.map(x=>({w:x.getBoundingClientRect().width,h:x.getBoundingClientRect().height,current:x.getAttribute('aria-current')})),numeric:root.textContent.includes('1 / 5'),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
        assert(!state.overflow,`Review pagination fits at ${width}px: ${JSON.stringify(state)}`);
        if(width===320&&count===5) assert(state.numeric && !state.dots.length,"Five pages use the compact counter on narrow screens");
        else {assert(state.dots.length>0,`Page buttons are available at ${width}px`);assert(state.dots.every(dot=>dot.w>=44&&dot.h>=44),`Page buttons are usable touch targets: ${JSON.stringify(state)}`);assert.equal(state.dots.filter(dot=>dot.current==='page').length,1,"The current page is announced");}
        if(width===320&&count===5) {
          await browser.evaluate(`document.querySelector('[data-testid="review-carousel"] [aria-label="Next reviews"]').click()`);await delay(350);
          assert(await browser.evaluate(`document.querySelector('[data-testid="review-carousel"]').textContent.includes('2 / 5')`),"Compact pagination advances");
        } else {
          await browser.evaluate(`(()=>{const buttons=[...document.querySelectorAll('[data-testid="review-carousel"] button[aria-label^="Page "]')];buttons.at(-1).focus();buttons.at(-1).click()})()`);await delay(350);
          assert(await browser.evaluate(`document.querySelector('[data-testid="review-carousel"] button[aria-label^="Page "]:last-child')?.getAttribute('aria-current')==='page'`),"Selected page updates after activation");
        }
      }
      console.log("PASS native review pagination targets and current page at mobile and tablet widths.");return;
    }
    if (process.env.DBC_REVIEW_PHOTO_REVALIDATION_ONLY === "1") {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 1250, deviceScaleFactor: 1, mobile: true });
      await navigateToFreshDocument(browser, `http://127.0.0.1:${server.address().port}/`);
      await waitForCondition(() => browser.evaluate(`!!document.querySelector('[data-testid="review-carousel"] figcaption')`), "native review");
      await browser.evaluate(`document.querySelector('[data-testid="review-carousel"]').scrollIntoView();window.__nativeReviews=window.__nativeReviews.map((review,index)=>index?review:{...review,authorImage:"/images/home/maintained-cinema-gear-20261028.webp"});window.dispatchEvent(new Event('fixture-reviews'))`);
      const avatar = `document.querySelector('[data-testid="review-carousel"] figcaption img')`;
      await waitForCondition(() => browser.evaluate(`${avatar}?.naturalWidth > 0`), "the opt-in photo loads");
      const originalDocument = await browser.evaluate("performance.timeOrigin");
      await browser.evaluate(`window.__nativeReviews=window.__nativeReviews.map((review,index)=>index?review:{...review,authorImage:null});window.dispatchEvent(new Event('fixture-reviews'))`);
      await waitForCondition(() => browser.evaluate(`!${avatar}`), "the removed image leaves the open carousel");
      assert.equal(await browser.evaluate("performance.timeOrigin"),originalDocument);
      assert.match(await browser.evaluate(`document.querySelector('[data-testid="review-carousel"] figcaption').textContent`),/^CCrew member 1/);
      console.log("PASS a live photo withdrawal removes the already loaded image from the open native carousel without reloading the review.");
      return;
    }
    if (process.env.DBC_HYGGLO_PROFILE_LAYOUT_ONLY === "1") {
      for (const [width, height] of [[320, 568], [390, 700], [768, 900], [1440, 900]]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
        await navigateToFreshDocument(browser, `http://127.0.0.1:${server.address().port}/`);
        const selector = '[data-testid="hygglo-profile-tile"]';
        await waitForCondition(() => browser.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), "Hygglo profile tile");
        await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'start',behavior:'instant'})`);
        const sizes = await browser.evaluate(`(()=>{
          const section=document.querySelector(${JSON.stringify(selector)}),card=section.querySelector('.group'),
            cta=section.querySelector('a'),rating=section.querySelectorAll('.font-poster');
          const [first,second]=[...rating].map(value=>value.parentElement.getBoundingClientRect());
          const ctaBox=cta.getBoundingClientRect(),cardBox=card.getBoundingClientRect();
          const labelRange=new Range();
          labelRange.selectNode(cta.firstChild);
          return {height:cardBox.height,ctaHeight:ctaBox.height,labelLines:labelRange.getClientRects().length,ctaFits:ctaBox.left>=cardBox.left&&ctaBox.right<=cardBox.right,
            sameRow:Math.abs(first.top-second.top)<2,figuresFit:[...rating].every(value=>value.scrollWidth<=value.clientWidth+1),copy:section.textContent};
        })()`);
        const image=await browser.cmd("Page.captureScreenshot",{format:"png"});
        fs.writeFileSync(`/tmp/dbc-profile-land-${process.env.DBC_HYGGLO_CAPTURE || 'after'}-${width}.png`,Buffer.from(image.data,"base64"));
        assert(sizes.ctaHeight>=44&&sizes.labelLines===1&&sizes.ctaFits&&sizes.sameRow&&sizes.figuresFit,`Profile link and figures fit at ${width}px: ${JSON.stringify(sizes)}`);
        if (width<600) assert(sizes.height<=480,`The profile card fits a short phone without repeating the call to action: ${JSON.stringify(sizes)}`);
      }
      console.log("PASS Hygglo profile card fits at 320, 390, 768 and 1440 px.");
      return;
    }
    for (const [width, height] of [[320, 1250], [359, 1250], [360, 1250], [390, 1250], [420, 1250], [639, 1250], [640, 1200], [768, 1200], [1024, 1200], [1280, 1200], [1440, 1200], [2560, 1440]]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
      const fastReviewRotation = width === 390 ? "&fastReviewRotation=1" : "";
      const url = `http://127.0.0.1:${server.address().port}/?view=${width}${fastReviewRotation}`;
      const priorPhotoRequests = brokenPhotoRequests;
      const priorNativePhotoRequests = brokenNativePhotoRequests;
      await navigateToFreshDocument(browser, url);
      const featuredCard = '[data-testid="hygglo-trust-card"]';
      try {
        await waitForCondition(() => browser.evaluate(`!!document.querySelector('${featuredCard}')`), `the featured review tile at ${width}px`);
      } catch (error) {
        const pageState = await browser.evaluate(`(() => ({readyState:document.readyState,href:location.href,root:document.querySelector('#root')?.innerHTML.slice(0,1200),body:document.body.innerText.slice(0,500)}))()`);
        throw new Error(`${error.message}; page state: ${JSON.stringify(pageState)}; browser errors: ${JSON.stringify(browserErrors.slice(-10))}`);
      }
      const emptyReviewFallback = await browser.evaluate(`(() => {const card=document.querySelector('[data-testid="empty-review-fallback"] [data-testid="hygglo-trust-card"]');return{href:card?.getAttribute('href'),label:card?.getAttribute('aria-label'),copy:card?.textContent,eye:!!card?.querySelector('[data-testid="review-eye-glyph"]')}})()`);
      assert.equal(emptyReviewFallback.href, "/#reviews", `An empty review feed leaves a useful link at ${width}px`);
      assert.equal(emptyReviewFallback.label, "Explore renter reviews", `The empty-feed fallback is truthfully labelled at ${width}px`);
      assert.match(emptyReviewFallback.copy, /Real stories from London crews/);
      assert(emptyReviewFallback.eye, `The empty-feed fallback preserves the standalone eye mark at ${width}px`);
      await browser.evaluate(`(()=>{const tile=document.querySelector('${featuredCard}');tile?.querySelector('img[src^="/broken-review-photo.jpg"]')?.setAttribute('loading','eager');tile?.scrollIntoView({block:"center",behavior:"instant"})})()`);
      try {
        await waitForCondition(
          () => browser.evaluate(`(()=>{const fallback=document.querySelector('${featuredCard} [data-testid="reviewer-avatar-fallback"]'),images=[...document.querySelectorAll('${featuredCard} img[src^="/broken-review-photo.jpg"]')],rect=fallback?.getBoundingClientRect();return fallback?.getAttribute('aria-hidden')==='true'&&fallback.textContent.trim()==='R'&&rect?.width>0&&rect?.height>0&&images.every(image=>Number(getComputedStyle(image).opacity)===0)})()`),
          `the featured tile's broken-photo fallback at ${width}px`,
        );
      } catch (error) {
        const debug = await browser.evaluate(`(()=>{const tile=document.querySelector('${featuredCard}'),fallback=tile?.querySelector('[data-testid="reviewer-avatar-fallback"]'),images=[...tile?.querySelectorAll('img')??[]];return{width:innerWidth,tileText:tile?.innerText,fallbackAriaHidden:fallback?.getAttribute('aria-hidden'),fallbackText:fallback?.textContent,images:images.map(image=>({src:image.getAttribute('src'),complete:image.complete,naturalWidth:image.naturalWidth,opacity:getComputedStyle(image).opacity,loading:image.loading})),markup:tile?.innerHTML.slice(-1200),allReviewerFallbacks:[...document.querySelectorAll('[data-testid="reviewer-avatar-fallback"]')].slice(0,4).map(node=>({text:node.textContent,hidden:node.getAttribute('aria-hidden')}))}})()`);
        throw new Error(`${error.message}; photo state: ${JSON.stringify({ debug, brokenPhotoRequests, priorPhotoRequests })}`);
      }
      assert(brokenPhotoRequests > priorPhotoRequests, `The browser requests the intentionally missing reviewer photo at ${width}px`);
      // The shared photo hook gets one delayed recovery attempt. Let that attempt
      // finish before asserting the stable fallback, or a wide viewport can catch
      // the transient reinserted image between the first and final failure.
      await delay(1700);
      await waitForCondition(
        () => browser.evaluate(`(()=>{const fallback=document.querySelector('${featuredCard} [data-testid="reviewer-avatar-fallback"]'),images=[...document.querySelectorAll('${featuredCard} img[src^="/broken-review-photo.jpg"]')],rect=fallback?.getBoundingClientRect();return fallback?.getAttribute('aria-hidden')==='true'&&fallback.textContent.trim()==='R'&&rect?.width>0&&rect?.height>0&&images.every(image=>Number(getComputedStyle(image).opacity)===0)})()`),
        `the settled reviewer initials after the one recovery attempt at ${width}px`,
      );
      assert(await browser.evaluate(`!!document.querySelector('${featuredCard} [data-testid="reviewer-avatar-fallback"]')`), `The featured tile's missing source photo falls back to reviewer initials at ${width}px`);
      assert.equal(await browser.evaluate(`Array.from(document.querySelectorAll('${featuredCard} img[src^="/broken-review-photo.jpg"]')).some(image=>Number(getComputedStyle(image).opacity)>0)`), false, `The featured tile never shows a broken-image icon at ${width}px`);
      await browser.evaluate('document.querySelector("[data-testid=review-carousel]")?.scrollIntoView({block:"center",behavior:"instant"})');
      await waitForCondition(() => brokenNativePhotoRequests > priorNativePhotoRequests, `the native review's broken-photo request at ${width}px`);
      assert(brokenNativePhotoRequests > priorNativePhotoRequests, `The native review carousel requests its failed-photo fixture at ${width}px`);
      let nativeAvatar;
      await waitForCondition(async () => {
        nativeAvatar = await browser.evaluate(`(() => {
          const captions = [...document.querySelectorAll('[data-testid="review-card"] figcaption')];
          const caption = captions.find(node => node.querySelector('.text-sm')?.textContent === "Crew member 1");
          const avatar = caption?.querySelector('span');
          return avatar ? {hasImage:Boolean(avatar.querySelector('img')),initials:avatar.textContent.trim()} : null;
        })()`);
        return nativeAvatar?.initials === "C" && nativeAvatar.hasImage === false;
      }, `the native review card's initials fallback at ${width}px`);
      assert.deepEqual(nativeAvatar, { hasImage: false, initials: "C" }, `A failed native reviewer photo safely falls back to initials at ${width}px`);
      if (width === 390) {
        const carouselBeforeHover = await browser.evaluate(`(() => {const root=document.querySelector('[data-testid="review-carousel"]'),quote=root?.querySelector('[data-testid="review-card"] blockquote'),rect=root?.getBoundingClientRect();return{quote:quote?.textContent?.trim(),x:rect?rect.left+rect.width/2:0,y:rect?rect.top+rect.height/2:0,height:root?.getBoundingClientRect().height}})()`);
        assert(carouselBeforeHover.quote, "The native renter carousel has an initial visible review at 390px");
        await browser.cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: carouselBeforeHover.x, y: carouselBeforeHover.y });
        await waitForCondition(async () => {
          const current = await browser.evaluate(`document.querySelector('[data-testid="review-carousel"] [data-testid="review-card"] blockquote')?.textContent?.trim() ?? ""`);
          return current && current !== carouselBeforeHover.quote;
        }, "the native renter carousel advances while the pointer hovers over it", 2000);
        const carouselAfterHover = await browser.evaluate(`(() => {const root=document.querySelector('[data-testid="review-carousel"]');return{quote:root?.querySelector('[data-testid="review-card"] blockquote')?.textContent?.trim(),height:root?.getBoundingClientRect().height,pause:root?.querySelector('[aria-label*="Pause" i]')!==null}})()`);
        assert.notEqual(carouselAfterHover.quote, carouselBeforeHover.quote, "The native renter review continues moving while hovered");
        assert.equal(carouselAfterHover.height, carouselBeforeHover.height, "Rotating renter reviews does not change carousel height");
        assert.equal(carouselAfterHover.pause, false, "The renter review carousel has no pause button");
      }
      const card = '[data-testid="hygglo-trust-card"]';
      const initial = await browser.evaluate(`(() => {const tile=document.querySelector('${card}'),eye=tile.querySelector('[data-testid="review-eye-glyph"]'),label=tile.querySelector('span.inline-flex'),panel=tile.querySelector('.hygglo-trust-review-panel'),quote=tile.querySelector('blockquote'),r=tile.getBoundingClientRect(),e=eye.getBoundingClientRect(),l=label.getBoundingClientRect();return{href:tile.getAttribute('href'),height:r.height,eye:{width:e.width,height:e.height,left:e.left,right:e.right},label:{text:label.textContent.trim(),left:l.left,right:l.right,width:label.clientWidth,scrollWidth:label.scrollWidth},tile:{left:r.left,right:r.right},blur:getComputedStyle(panel).backdropFilter,lineClamp:getComputedStyle(quote).webkitLineClamp,rows:document.querySelectorAll('[data-testid=hygglo-review-row]').length,trackState:getComputedStyle(document.querySelector('.hygglo-review-track')).animationPlayState}})()`);
      assert.equal(initial.href, "/#reviews", `Featured tile links to the review section at ${width}px`);
      assert.equal(initial.label.text, "Trust that is earned", `The complete trust label remains present at ${width}px`);
      assert(parseFloat(await browser.evaluate(`getComputedStyle(document.querySelector('${card} span.inline-flex')).fontSize`)) >= (width >= 1280 ? 12 : width >= 640 ? 11 : 10), `The trust label remains readable at ${width}px`);
      assert(await browser.evaluate(`(()=>{const tile=document.querySelector('${card}'),label=tile.querySelector('span.inline-flex'),panel=tile.querySelector('.hygglo-trust-review-panel');return label.getBoundingClientRect().bottom<=panel.getBoundingClientRect().top})()`), `The wrapped trust label stays above the review at ${width}px`);
      assert(initial.label.scrollWidth <= initial.label.width && initial.label.left >= initial.tile.left && initial.label.right <= initial.eye.left && initial.eye.right <= initial.tile.right, `The trust label and standalone eye stay fully inside the tile without clipping or overlap at ${width}px: ${JSON.stringify(initial)}`);
      assert(initial.eye.width >= 36 && initial.eye.height >= 36, `The standalone eye stays large at ${width}px: ${JSON.stringify(initial)}`);
      assert.match(initial.blur, /blur\(/, `The review sits on a frosted glass card at ${width}px`);
      assert.equal(initial.lineClamp, width < 360 ? "1" : width < 640 ? "2" : "3", `The featured review uses a responsive quote clamp at ${width}px`);
      assert.equal(initial.rows, 3, `All 100 source reviews render into three marquee rows at ${width}px`);
      assert.equal(await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="hygglo-review-card"]')).some(card=>/hygglo/i.test(card.textContent))`), false, `Individual review cards do not display the marketplace name at ${width}px`);
      assert.equal(initial.trackState, "running", `The review marquee starts moving at ${width}px`);
      if (width === 390) {
        const transition = await browser.evaluate(`new Promise(resolve => {
          const samples = []; const started = performance.now();
          function sample(now) {
            const stack = document.querySelector('.hygglo-trust-review-stack');
            const active = stack?.querySelector('.hygglo-trust-review-layer--active');
            const previous = stack?.querySelector('.hygglo-trust-review-layer--previous');
            if (active && previous) samples.push({ active: Number(getComputedStyle(active).opacity), previous: Number(getComputedStyle(previous).opacity) });
            if (now - started < 5200) requestAnimationFrame(sample); else resolve(samples);
          }
          requestAnimationFrame(sample);
        })`);
        assert(transition.length > 3, 'A complete featured review transition was observed');
        assert(transition.every(sample => Math.min(sample.active, sample.previous) < 0.02), `Two review quotes never remain visible at the same time: ${JSON.stringify(transition.filter(sample => Math.min(sample.active, sample.previous) >= 0.02).slice(0, 4))}`);
        const point = await browser.evaluate(`(() => {
          const row = document.querySelector('[data-testid="hygglo-review-row"]');
          row.scrollIntoView({block:'center',behavior:'instant'});
          const bounds = row.getBoundingClientRect();
          return {x:Math.floor(bounds.left+bounds.width/2),y:Math.floor(bounds.top+bounds.height/2)};
        })()`);
        await browser.cmd("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
        const motionSample = `(() => {
          const track = document.querySelector('.hygglo-review-track');
          return {x:new DOMMatrix(getComputedStyle(track).transform).m41,state:getComputedStyle(track).animationPlayState};
        })()`;
        const beforeHover = await browser.evaluate(motionSample);
        assert.equal(beforeHover.state, "running");
        await waitForCondition(async () => Math.abs((await browser.evaluate(motionSample)).x - beforeHover.x) > 2,
          "the Hygglo review rail continues translating while hovered");
      }
      await browser.evaluate(`document.querySelectorAll('[data-testid="hygglo-review-card"] img[src="/images/home/maintained-cinema-gear-20261028.webp"]').forEach(img=>img.loading='eager')`);
      await waitForCondition(() => browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="hygglo-review-card"] img[src="/images/home/maintained-cinema-gear-20261028.webp"]')).some(img=>img.complete && img.naturalWidth>0 && Number(getComputedStyle(img).opacity)===1)`), `a successfully loaded review photo at ${width}px`);
      assert.equal(await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="hygglo-review-card"] img')).every(img=>Number(getComputedStyle(img).opacity)===0 || (img.complete && img.naturalWidth>0))`), true, `Loading or broken review photos never show a broken-image icon at ${width}px`);
      if ([320, 390, 768, 1024, 1280, 1440, 2560].includes(width)) {
        const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
        fs.writeFileSync(`/tmp/dbcinema-home-review-${width}.png`, Buffer.from(screenshot.data, "base64"));
      }
      if (width === 320) {
        await browser.evaluate(`document.querySelector('[aria-label="Rental and review figures"]').scrollIntoView({block:"center",behavior:"instant"})`);
        await delay(250);
        assert.deepEqual(await browser.evaluate("window.__negativeCounts"), [], "A frame timestamp earlier than the animation start never displays negative rental figures");
      }
      if (width === 390) {
        const beforeRotation = await browser.evaluate(`(() => {const tile=document.querySelector('${card}'),panel=tile.querySelector('.hygglo-trust-review-panel'),quote=tile.querySelector('blockquote'),tileRect=tile.getBoundingClientRect(),panelRect=panel.getBoundingClientRect();return{text:quote.textContent,width:tileRect.width,height:tileRect.height,panelTop:panelRect.top,panelHeight:panelRect.height}})()`);
        await delay(4200);
        const afterRotation = await browser.evaluate(`(() => {const tile=document.querySelector('${card}'),panel=tile.querySelector('.hygglo-trust-review-panel'),quote=tile.querySelector('blockquote'),tileRect=tile.getBoundingClientRect(),panelRect=panel.getBoundingClientRect();return{text:quote.textContent,width:tileRect.width,height:tileRect.height,panelTop:panelRect.top,panelHeight:panelRect.height}})()`);
        assert.notEqual(afterRotation.text, beforeRotation.text, "The featured quote advances to another renter review on mobile");
        for (const key of ["width", "height", "panelTop", "panelHeight"])
          assert(Math.abs(afterRotation[key] - beforeRotation[key]) < 1, `Review rotation does not shift the featured card or frosted panel on mobile: ${JSON.stringify({beforeRotation,afterRotation})}`);
      }
      const dimensions = await browser.evaluate(`(() => {const tile=document.querySelector('${card}'),quote=tile.querySelector('blockquote'),height=tile.getBoundingClientRect().height;quote.textContent='Long synthetic review. '.repeat(100);return{before:height,after:tile.getBoundingClientRect().height,quote:quote.getBoundingClientRect().height,scroll:quote.scrollHeight}})()`);
      assert.equal(dimensions.before, dimensions.after, `A long featured review cannot expand its card at ${width}px`);
      assert(dimensions.scroll > dimensions.quote, `Long text is clipped within the quote window at ${width}px`);
      const avatarPoint = await browser.evaluate(`(() => {const tile=document.querySelector('${card}'),panel=tile.querySelector('.hygglo-trust-review-panel'),avatar=panel.querySelector('[data-testid="reviewer-avatar-fallback"], img'),rect=avatar.getBoundingClientRect();return{x:rect.left+rect.width/2,y:rect.top+rect.height/2}})()`);
      await browser.cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: avatarPoint.x, y: avatarPoint.y });
      // Let the browser apply the hover and any pending review rotation before measuring.
      await browser.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
      const hoveredAvatar = await browser.evaluate(`(() => {const tile=document.querySelector('${card}'),panel=tile.querySelector('.hygglo-trust-review-panel'),avatar=panel.querySelector('[data-testid="reviewer-avatar-fallback"], img'),tileRect=tile.getBoundingClientRect(),panelRect=panel.getBoundingClientRect(),avatarRect=avatar.getBoundingClientRect();return{tile:tileRect.toJSON(),panel:panelRect.toJSON(),tileHeight:tileRect.height,panelInside:panelRect.left>=tileRect.left&&panelRect.right<=tileRect.right&&panelRect.top>=tileRect.top&&panelRect.bottom<=tileRect.bottom,avatarInside:avatarRect.left>=panelRect.left&&avatarRect.right<=panelRect.right&&avatarRect.top>=panelRect.top&&avatarRect.bottom<=panelRect.bottom,avatarSquare:Math.abs(avatarRect.width-avatarRect.height)<1,avatarRound:getComputedStyle(avatar).borderRadius,avatarWidth:avatarRect.width,avatarHeight:avatarRect.height,avatarFit:avatar.tagName==='IMG'?getComputedStyle(avatar).objectFit:'fallback'}})()`);
      assert.equal(hoveredAvatar.tileHeight, dimensions.before, `Hovering a review photo cannot resize the featured tile at ${width}px`);
      assert(hoveredAvatar.panelInside && hoveredAvatar.avatarInside, `The frosted review panel and renter avatar stay within their card bounds on hover at ${width}px: ${JSON.stringify(hoveredAvatar)}`);
      assert(hoveredAvatar.avatarSquare && Number.parseFloat(hoveredAvatar.avatarRound) >= Math.min(hoveredAvatar.avatarWidth, hoveredAvatar.avatarHeight) / 2, `The renter photo remains a circular, non-distorting avatar at ${width}px: ${JSON.stringify(hoveredAvatar)}`);
      if (hoveredAvatar.avatarFit !== "fallback") assert.equal(hoveredAvatar.avatarFit, "cover", `The source reviewer photo keeps its intended crop at ${width}px`);
      if (width === 390 || width === 1440) {
        const railPoint = await browser.evaluate(`(() => {
          const row = document.querySelector('[data-testid="hygglo-review-row"]');
          row.scrollIntoView({ block: 'center', behavior: 'instant' });
          row.focus({ preventScroll: true });
          const rect = row.getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })()`);
        if (width === 1440) await browser.cmd("Input.dispatchMouseEvent", { type: "mouseMoved", ...railPoint });
        const railState = `(() => {
          const row = document.querySelector('[data-testid="hygglo-review-row"]');
          const track = row.querySelector('.hygglo-review-track');
          return { hovered: row.matches(':hover'), focused: document.activeElement === row,
            state: getComputedStyle(track).animationPlayState, x: new DOMMatrix(getComputedStyle(track).transform).m41 };
        })()`;
        const beforeMotion = await browser.evaluate(railState);
        assert.equal(beforeMotion.focused, true, `The visible review rail has keyboard focus at ${width}px`);
        if (width === 1440) assert.equal(beforeMotion.hovered, true, "The pointer visibly hovers over the below-fold review rail");
        assert.equal(beforeMotion.state, "running", `The focused marquee continues running at ${width}px`);
        await waitForCondition(async () => {
          const afterMotion = await browser.evaluate(railState);
          return afterMotion.focused && (width !== 1440 || afterMotion.hovered) && Math.abs(afterMotion.x - beforeMotion.x) > 3;
        }, `the rendered review rail moves while focused${width === 1440 ? " and hovered" : ""} at ${width}px`);
      }
      await browser.evaluate(`document.querySelector('[aria-label="Rental and review figures"]').scrollIntoView({block:"center",behavior:"instant"})`);
      await waitForCondition(async () => {
        const values = await browser.evaluate(`Array.from(document.querySelectorAll('[aria-label="Rental and review figures"] [aria-hidden="true"].tabular-nums')).map(node=>node.textContent)`);
        return JSON.stringify(values) === JSON.stringify(["4.73", "1,300+", "175"]);
      }, `the public count-up reaches 4.73 / 1,300+ / 175 at ${width}px`);
      const figures = await browser.evaluate(`Array.from(document.querySelectorAll('[aria-label="Rental and review figures"] [aria-hidden="true"].tabular-nums')).map(node=>node.textContent)`);
      assert.deepEqual(figures, ["4.73", "1,300+", "175"], `The visible profile rating, review lower bound, and item count finish counting at ${width}px`);
      if ([320, 390, 768, 1024, 1280, 1440].includes(width)) {
        const profileBounds = await browser.evaluate(`(() => {const tile=document.querySelector('[data-testid="hygglo-profile-tile"]'),link=tile?.querySelector('[data-testid="hygglo-profile-link"]'),rect=tile?.getBoundingClientRect();return tile&&link&&rect?{href:link.href,copy:tile.textContent,scrollWidth:tile.scrollWidth,clientWidth:tile.clientWidth,left:rect.left,right:rect.right,linkHeight:link.getBoundingClientRect().height}:null})()`);
        assert(profileBounds, `The bottom Hygglo profile tile renders at ${width}px`);
        assert(profileBounds.href.startsWith("https://hygglo.com/uk/users/dbcinemarentals"), `The profile CTA keeps its public destination at ${width}px`);
        assert.match(profileBounds.copy, /We also rent through Hygglo/);
        assert.match(profileBounds.copy, /1,300\+/);
        const profileFigures = await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="hygglo-profile-tile"] .font-poster')).map(node=>node.textContent?.trim())`);
        assert.deepEqual(profileFigures, ["4.73/5", "1,300+"], `The Hygglo tile does not repeat a lower or stale aggregate at ${width}px`);
        assert(profileBounds.right <= width && profileBounds.left >= 0 && profileBounds.scrollWidth <= profileBounds.clientWidth + 1, `The Hygglo tile stays within the viewport at ${width}px: ${JSON.stringify(profileBounds)}`);
        assert(profileBounds.linkHeight >= 44, `The Hygglo link remains easy to tap at ${width}px`);
        const statBounds = await browser.evaluate(`(() => [...document.querySelectorAll('[data-testid="hygglo-profile-tile"] .font-poster')].map(value=>{const card=value.parentElement,rect=card.getBoundingClientRect(),valueRect=value.getBoundingClientRect();return{card:{left:rect.left,right:rect.right},value:{left:valueRect.left,right:valueRect.right,scrollWidth:value.scrollWidth,clientWidth:value.clientWidth}}}))()`);
        assert.equal(statBounds.length, 2, `Both public profile figures render in the Hygglo tile at ${width}px`);
        assert(statBounds.every(stat => stat.value.left >= stat.card.left && stat.value.right <= stat.card.right && stat.value.scrollWidth <= stat.value.clientWidth + 1), `Rating and full review count fit inside their individual cards at ${width}px: ${JSON.stringify(statBounds)}`);
        await browser.evaluate(`document.querySelector('[data-testid="hygglo-profile-tile"]').scrollIntoView({block:"center",behavior:"instant"})`);
        await delay(100);
        const profileScreenshot = await browser.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbcinema-hygglo-profile-${width}.png`, Buffer.from(profileScreenshot.data, "base64"));
        await browser.evaluate(`document.querySelector('[aria-label="Rental and review figures"]').scrollIntoView({block:"center",behavior:"instant"})`);
        await delay(100);
        const settledStatsScreenshot = await browser.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbcinema-home-review-stats-${width}.png`, Buffer.from(settledStatsScreenshot.data, "base64"));
      }
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 3, mobile: true });
    await browser.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await navigateToFreshDocument(browser, `http://127.0.0.1:${server.address().port}/?view=390&motion=reduced&fastReviewRotation=1`);
    await waitForCondition(() => browser.evaluate(`!!document.querySelector('[data-testid="hygglo-trust-card"]')`), "the reduced-motion mobile review tile");
    const reducedMotionBefore = await browser.evaluate(`(() => {const tile=document.querySelector('[data-testid="hygglo-trust-card"]'),eye=tile.querySelector('[data-testid="review-eye-glyph"]'),quote=tile.querySelector('blockquote'),panel=tile.querySelector('.hygglo-trust-review-panel'),tileRect=tile.getBoundingClientRect(),panelRect=panel.getBoundingClientRect();return{text:quote.textContent,width:tileRect.width,height:tileRect.height,panelTop:panelRect.top,panelHeight:panelRect.height,eyeAnimation:getComputedStyle(eye).animationName,irisAnimation:getComputedStyle(eye.querySelector('.review-eye-iris')).animationName,quoteAnimation:getComputedStyle(quote).animationName,edgeAnimation:getComputedStyle(tile,'::after').animationName}})()`);
    assert.equal(reducedMotionBefore.eyeAnimation, "none", "Reduced motion disables the eye pulse");
    assert.equal(reducedMotionBefore.irisAnimation, "none", "Reduced motion disables eye movement");
    assert.equal(reducedMotionBefore.quoteAnimation, "none", "Reduced motion disables the quote entrance transition");
    assert.equal(reducedMotionBefore.edgeAnimation, "none", "Reduced motion disables the tile-edge animation");
    const nativeQuote = `document.querySelector('[data-testid="review-carousel"] blockquote')?.textContent`;
    const nativeBefore = await browser.evaluate(nativeQuote);
    assert(nativeBefore, "The native renter reviews are visible in reduced motion");
    const reducedMotionScreenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    fs.writeFileSync("/tmp/dbcinema-home-review-390-reduced.png", Buffer.from(reducedMotionScreenshot.data, "base64"));
    await delay(4200);
    const reducedMotionAfter = await browser.evaluate(`(() => {const tile=document.querySelector('[data-testid="hygglo-trust-card"]'),quote=tile.querySelector('blockquote'),panel=tile.querySelector('.hygglo-trust-review-panel'),tileRect=tile.getBoundingClientRect(),panelRect=panel.getBoundingClientRect();return{text:quote.textContent,width:tileRect.width,height:tileRect.height,panelTop:panelRect.top,panelHeight:panelRect.height}})()`);
    assert.equal(reducedMotionAfter.text, reducedMotionBefore.text, "Reduced motion leaves the featured review stable instead of auto-rotating");
    assert.equal(await browser.evaluate(nativeQuote), nativeBefore, "Native renter reviews remain still with reduced motion");
    await browser.evaluate(`document.querySelector('[aria-label="Next reviews"]').click()`);
    await waitForCondition(async () => (await browser.evaluate(nativeQuote)) !== nativeBefore, "manual review paging remains available");
    for (const key of ["width", "height", "panelTop", "panelHeight"])
      assert(Math.abs(reducedMotionAfter[key] - reducedMotionBefore[key]) < 1, `The reduced-motion tile remains geometrically stable: ${JSON.stringify({reducedMotionBefore,reducedMotionAfter})}`);
    console.log("PASS home review showcase fixture: frosted featured card, standalone eye, clamped quote, full moving reviews, count-up figures, section order, and no top-nav Reviews link.");
  } finally {
    if (browser) {
      try { await browser.cmd("Browser.close"); } catch {}
    }
    browser?.close();
    if (launched) await launched.close();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
    await removeChromeProfileWithRetry(chromeDir);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
