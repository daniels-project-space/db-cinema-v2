const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const membershipSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", membershipSource.slice(0, membershipSource.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

const aliases = new Map([
  ["next/image", `import React from "react"; export default function Image({priority,sizes,fill,placeholder,...props}){return <img {...props} data-priority={priority?"true":undefined}/>}`],
  ["next/link", `import React from "react"; export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`],
  ["next/navigation", `export function useRouter(){return {push(){}}} export function usePathname(){return location.pathname}`],
  ["@/lib/analytics", `export const readConsent=()=>null;export const isAdminPath=p=>p.startsWith('/admin');export const applyConsent=choice=>window.applied=choice;export const trackGenerateLead=()=>{};`],
  ["@/lib/firstPartyAnalytics", `export const onAnalyticsConsentChange=()=>()=>{};export const trackFirstPartyEvent=()=>{};`],
  ["@/components/gaffer/GafferFocus", `export function useGafferFocus(){return {focusedId:window.location.pathname==="/card"?"synthetic-arri-alexa-mini-lf":null,suggestedIds:[]}}`],
  ["@/components/account/AccountProvider", `export function useAccount(){return {me:null,toggleFavorite(){}}}`],
  ["@/components/SiteHeader", `export function SiteHeader(){return <header className="flex h-14 items-center border-b border-white/10 bg-black px-4 text-sm text-white">DB CINEMA</header>}`],
  ["@/components/booking/BookingPanel", `export function BookingPanel({listing}){return <section data-testid="fixture-booking-panel" className="spot gradient-border rounded-2xl p-4 sm:p-6"><p className="hud-label text-accent-300">Your rental</p><h2 className="mt-2 font-display text-xl font-semibold text-white">Choose dates</h2><p className="mt-2 text-sm text-white/55">{listing.title}</p><div className="mt-5 grid grid-cols-2 gap-2"><button className="glass min-h-11 rounded-xl">Start date</button><button className="glass min-h-11 rounded-xl">End date</button></div><button className="btn-primary mt-4 min-h-11 w-full">Add to your kit</button></section>}`],
  ["@/components/booking/GearDetailAlternatives", `export function GearDetailAlternatives(){return <section data-testid="gear-detail-alternatives">See available alternatives</section>}`],
  ["@/components/booking/RentalContentsList", `export function RentalContentsList(){return null}`],
  ["@/components/Recommendations", `export function Recommendations(){return null}`],
  ["@/components/booking/Calendar", `export function addDaysIso(value){const date=new Date(value+"T00:00:00Z");date.setUTCDate(date.getUTCDate()+1);return date.toISOString().slice(0,10)} export function daysInclusive(start,end){return start&&end?Math.floor((Date.parse(end)-Date.parse(start))/86400000)+1:0} export function Calendar(){return null}`],
  ["@/lib/dateSelection", `export { pickRentalDates, withinRentalDateSpan } from "./src/lib/dateSelection.ts";`],
  ["@/lib/session", `export function getSessionId(){return "synthetic-catalog-visual-audit"}`],
  ["@/lib/pricing", `export { quote } from "./shared/rentalPricing.ts"; export function money(value){return Number(value).toFixed(2)}export function formatRate(value){const rounded=Math.round(value*100)/100;return new Intl.NumberFormat('en-GB',{minimumFractionDigits:0,maximumFractionDigits:2}).format(rounded)} export function formatGbp(value){return new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(value)}`],
  ["@/lib/pageMetadata", `export function publicPageMetadata(){return {}}`],
  ["@/lib/currentLegalVersion", `export async function currentLegalVersion(){return "2026-11-v31"}`],
  ["@/components/GafferCall", `export function GafferCall({label}){return <button type="button" className="btn-primary min-h-11">{label}</button>}`],
  ["@/lib/site", `export const HOURS_WINDOWS=[{opens:"10:00",closes:"13:00"},{opens:"16:00",closes:"20:00"}]`],
  ["convex/react", `export function useQuery(reference){const key=String(reference);return key==="catalog.getListingBySlug"?window.__listing:key==="reviews.stats"?{average:"4.9",count:128}:undefined} export function useQueries(requests){return Object.fromEntries(Object.entries(requests).map(([key,{query}])=>[key,useQuery(query)]))} export function useMutation(){return async()=>null} export function useConvex(){return {query:async()=>[]}}`],
  ["convex/server", `export const getFunctionName=reference=>String(reference);`],
  ["@cvx/_generated/api", `export const api=new Proxy({}, {get:(_,namespace)=>new Proxy({}, {get:(_,name)=>String(namespace)+"."+String(name)})})`],
]);

const plugin = {
  name: "synthetic-mobile-catalog-page-fixture",
  setup(build) {
    for (const [specifier, contents] of aliases) {
      const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      build.onResolve({ filter: new RegExp("^" + escaped + "$") }, () => ({ path: specifier, namespace: "catalog-fixture" }));
      build.onLoad({ filter: /.*/, namespace: "catalog-fixture" }, args => ({ loader: "jsx", resolveDir: root, contents: aliases.get(args.path) }));
    }
  },
};

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-mobile-catalog-pages-"));
  const result = await esbuild.build({
    entryPoints: [path.join(root, "scripts/fixtures/mobile-catalog-pages.tsx")],
    outfile: path.join(temp, "bundle.js"), bundle: true, platform: "browser", format: "iife", jsx: "automatic",
    tsconfig: path.join(root, "tsconfig.json"), plugins: [plugin], define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  });
  const js = fs.readFileSync(path.join(temp, "bundle.js"), "utf8");
  assert(js.length > 10_000, "Actual GearCard, GearDetailClient and HowItWorksPage bundle in the local fixture");
  const css = await require("postcss")([require("@tailwindcss/postcss")({ base: root })]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const assets = new Map([
    ["/arri-deconstruct-poster.jpg", ["image/jpeg", path.join(root, "public/arri-deconstruct-poster.jpg")]],
    ["/images/home/maintained-cinema-gear-20261028.webp", ["image/webp", path.join(root, "public/images/home/maintained-cinema-gear-20261028.webp")]],
    ["/images/home/rental-flow-atlas-20261103-fixed.webp", ["image/webp", path.join(root, "public/images/home/rental-flow-atlas-20261103-fixed.webp")]],
  ]);
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(js); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css.css); }
    const asset = assets.get(request.url);
    if (asset) { response.setHeader("content-type", asset[0]); return fs.createReadStream(asset[1]).pipe(response); }
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><style>body{margin:0;background:#08090a;color:#eee}</style></head><body><div id="root"></div><script>window.__listing=${JSON.stringify({
      _id: "synthetic-arri-alexa-mini-lf", slug: "arri-alexa-mini-lf", title: "ARRI Alexa Mini LF cinema camera with production accessories", category: "Cameras", itemType: "camera", isPackage: false, heroImage: "/arri-deconstruct-poster.jpg", imageSources: ["/images/home/maintained-cinema-gear-20261028.webp"], gallery: ["/arri-deconstruct-poster.jpg", "/images/home/maintained-cinema-gear-20261028.webp"], description: "Professional cinema camera for hire in London.", pricing: { daily: 240, day3: 210, day7: 180 }, depositAmount: 100, minimumRentalDays: 1, quietDeal: null, displayOnly: false, bookable: true, unavailableDates: [], demandScore: 65, knowledge: { features: ["Large-format 4.5K sensor", "Production-ready camera body"], bestFor: ["narrative", "commercial"], tips: ["Bring compatible media and power."], limits: [] },
    })};const listingParams=new URLSearchParams(location.search);if(listingParams.has('marketing'))Object.assign(window.__listing,{marketingOnly:true,bookable:false});if(listingParams.has('unknown-bookable'))delete window.__listing.bookable;</script><script src="/bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-mobile-catalog-pages-chrome-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) { try { port = global.__dbcLaunch0.port; } catch { await wait(100); } }
    assert(port, "Isolated local Chromium starts for this synthetic fixture");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect("about:blank"); await browser.cmd("Page.enable"); await browser.cmd("Runtime.enable");
    browser.on(event => { if (event.method === "Runtime.exceptionThrown" || event.method === "Log.entryAdded") console.error("BROWSER", JSON.stringify(event.params).slice(0, 900)); });
    const out = "/tmp/dbc-mobile-catalog-pages"; fs.mkdirSync(out, { recursive: true });
    if (process.env.DBC_FAQ_ACCORDION_ONLY === "1") {
      for (const width of [320, 390, 768, 1440]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 640, deviceScaleFactor: 1, mobile: width < 600 });
        await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/faq` });
        for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('main button[aria-expanded]')`); attempt++) await wait(50);
        const getState = () => browser.evaluate(`(()=>{
          const buttons=[...document.querySelectorAll('main button[aria-expanded]')];
          return buttons.slice(0,2).map(button=>{
            const panel=document.getElementById(button.getAttribute('aria-controls'));
            return {expanded:button.getAttribute('aria-expanded'),hidden:panel.getAttribute('aria-hidden'),inert:panel.inert,
              buttonHeight:button.getBoundingClientRect().height,overflow:button.scrollWidth>button.clientWidth+1,id:panel.id};
          });
        })()`);
        await browser.evaluate(`(()=>{const second=document.querySelectorAll('main button[aria-expanded]')[1];second.scrollIntoView({block:'center',behavior:'instant'});second.focus({preventScroll:true})})()`);
        await browser.cmd("Input.dispatchKeyEvent", { type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:"\r",unmodifiedText:"\r" });
        await browser.cmd("Input.dispatchKeyEvent", { type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13 });
        await wait(500);
        fs.writeFileSync(path.join(out,`faq-accordion-${process.env.DBC_FAQ_CAPTURE||'after'}-${width}.png`),Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        const state = await getState();
        assert.deepEqual(state.map(item=>[item.expanded,item.hidden,item.inert]),[["false","true",true],["true","false",false]],"Collapsed answers are hidden from assistive technology and the new answer is exposed");
        assert(state.every(item=>item.buttonHeight>=44&&!item.overflow)&&state[0].id!==state[1].id);
        const support = await browser.evaluate(`(()=>{
          const link=document.querySelector('main a[href="/account"]');
          const bounds=link.getBoundingClientRect();
          return {height:bounds.height,withinViewport:bounds.left>=0&&bounds.right<=innerWidth};
        })()`);
        assert(support.height>=44&&support.withinViewport,"Account support stays easy to tap after the FAQ");
      }
      console.log("PASS FAQ keyboard disclosure and accessible visibility at 320, 390, 768 and 1440 px.");
      return;
    }
    if (process.env.DBC_RENTAL_GUIDE_TOUCH_ONLY === "1") {
      for (const [width, height] of [[320, 520], [390, 740], [768, 900], [1440, 900]]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
        await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/how-it-works` });
        for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('main a[href="/membership"]')`); attempt++) await wait(50);
        const link = 'main a[href="/membership"]';
        await browser.evaluate(`(()=>{const link=document.querySelector(${JSON.stringify(link)});link.scrollIntoView({block:'center',behavior:'instant'});link.focus({preventScroll:true})})()`);
        await wait(700);
        const target = await browser.evaluate(`(()=>{
          const link=document.querySelector(${JSON.stringify(link)}),rect=link.getBoundingClientRect(),copy=link.previousElementSibling.getBoundingClientRect();
          return {height:rect.height,width:rect.width,hit:document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)?.closest('a')===link,
            inViewport:rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight,
            overlaps:rect.left<copy.right&&rect.right>copy.left&&rect.top<copy.bottom&&rect.bottom>copy.top};
        })()`);
        fs.writeFileSync(path.join(out,`rental-guide-membership-${process.env.DBC_GUIDE_CAPTURE||'after'}-${width}.png`),Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(target.height>=44&&target.width>=44&&target.hit&&target.inViewport&&!target.overlaps,JSON.stringify(target));
      }
      console.log("PASS rental guide membership action remains clear and touch-sized at 320, 390, 768 and 1440 px.");
      return;
    }
    for (const pathname of ["/card", "/detail", "/detail?marketing", "/how-it-works"]) {
      for (const width of [320, 390, 430, 768, 1440]) {
        const mobile = width < 768;
        const isDetail = pathname.startsWith("/detail");
        const isMarketingDetail = pathname.includes("marketing");
        await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: mobile ? 3 : 1, mobile });
        await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}${pathname}` });
        for (let attempt = 0; attempt < 80 && !await browser.evaluate(`document.querySelector("main")?.children.length>0`); attempt++) await wait(50);
        for (let attempt = 0; attempt < 30 && !await browser.evaluate(`(() => [...document.querySelectorAll("img")].length>0 && [...document.querySelectorAll("img")].every(image=>image.complete&&image.naturalWidth>0))()`); attempt++) await wait(50);
        if (isDetail) await wait(900);
        const metrics = await browser.evaluate(`(()=>{const main=document.querySelector("main"),images=[...document.querySelectorAll("img")],textNodes=[...document.querySelectorAll("h1,h2,h3,p,button")],card=document.querySelector(".gear-card"),link=card?.querySelector("a"),booking=document.querySelector("[data-testid='fixture-booking-panel']"),picture=images.find(img=>img.alt.includes("ARRI Alexa")),flowImage=images.find(img=>img.alt.includes("camera team prepares")),title=document.querySelector("h1"),steps=[...document.querySelectorAll("h2,h3")].filter(h=>/^Browse|^Pick your dates|^Book & pay securely|^Pickup or delivery/.test(h.textContent)),stepCards=[...document.querySelectorAll("[data-testid='how-it-works-step']")],stepBackgrounds=stepCards.map(item=>getComputedStyle(item.firstElementChild.firstElementChild).backgroundImage),stepPositions=stepCards.map(item=>getComputedStyle(item.firstElementChild.firstElementChild).backgroundPosition);const r=e=>{const x=e?.getBoundingClientRect();return x&&{left:x.left,right:x.right,top:x.top,bottom:x.bottom,width:x.width,height:x.height}};const pageText=main?.innerText??"";return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,main:r(main),card:r(card),cardImage:r(picture),cardImageLoaded:!!picture&&picture.complete&&picture.naturalWidth>0,cardImageSrc:picture?.currentSrc,howImageLoaded:!!flowImage&&flowImage.complete&&flowImage.naturalWidth>0,howImageSrc:flowImage?.currentSrc,stepBackgrounds,stepPositions,cardTitle:r(card?.querySelector("h3")),cardPrice:r(card?.querySelector(".text-accent-400")),favorite:r(card?.querySelector("button[aria-label='Add favourite']")),nestedButtons:link?.querySelectorAll("button").length??0,chooseDates:link?.textContent?.includes("Choose dates")??false,gafferFocused:card?.dataset.gafferFocus==="true",gafferBadgeVisible:!!card?.querySelector(".gaffer-pick-badge"),detailTitle:r(title),booking:r(booking),steps:steps.map(r),hasCheckoutTimes:pageText.includes("Set exact pickup and return times at checkout."),paidBookingReserves:pageText.includes("your paid booking reserves the items while it is pending"),confirmationGate:pageText.includes("The rental is confirmed once payment and any required verification pass."),verificationDeadline:pageText.includes("by two hours after the earliest scheduled London pickup"),currentCancellationRanges:["7+ days before the first item starts","More than 48 hours before pickup","48 hours or less before pickup"].every(range=>pageText.includes(range)),currentCompanyCancellation:pageText.includes("If DB Cinema cancels"),policyVisible:!!document.querySelector("#cancellation-quick-guide-title"),textOutside:[...textNodes].filter(e=>{const b=e.getBoundingClientRect();return getComputedStyle(e).display!=="none"&&(b.left < -1||b.right > innerWidth+1)}).map(e=>e.textContent.trim().slice(0,48))}})()`);
        console.log(`AUDIT ${pathname} ${width}px ${JSON.stringify(metrics)}`);
        assert(metrics.scrollWidth <= width, `${pathname} stays inside ${width}px: ${JSON.stringify(metrics)}`);
        assert.deepEqual(metrics.textOutside, [], `${pathname} has no clipped or overflowing text at ${width}px: ${JSON.stringify(metrics.textOutside)}`);
        if (pathname === "/card") {
          assert(metrics.cardImageLoaded, `The real listing photo loads on the GearCard at ${width}px`);
          assert(metrics.favorite.width >= 44 && metrics.favorite.height >= 44, `The favourite control meets a 44px touch target at ${width}px: ${JSON.stringify(metrics.favorite)}`);
          assert(metrics.cardTitle.left >= metrics.card.left && metrics.cardTitle.right <= metrics.card.right, `Long listing title stays in its card at ${width}px`);
          assert(metrics.cardPrice.left >= metrics.card.left && metrics.cardPrice.right <= metrics.card.right, `Listing price stays in its card at ${width}px`);
          assert.equal(metrics.nestedButtons, 0, `The listing link contains no nested action buttons at ${width}px`);
          assert.equal(metrics.chooseDates, true, `The listing link clearly invites renters to choose dates at ${width}px`);
          assert.equal(metrics.gafferFocused, true, `The listing focus still works without a text badge at ${width}px`);
          assert.equal(metrics.gafferBadgeVisible, false, `Gaffer's extra pick badge is absent while the selected listing highlight still works at ${width}px`);
        }
        if (isDetail) {
          assert(metrics.cardImageLoaded, `The real listing photo loads on the detail page at ${width}px`);
          assert(metrics.detailTitle.width > 0, `Product detail title is visible at ${width}px`);
          if (isMarketingDetail) {
            assert(metrics.booking?.width > 0, `A demand listing keeps the normal date-and-add panel at ${width}px`);
            assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="gear-detail-alternatives"]')`), false, `A demand listing does not detour to alternatives before it reaches the kit at ${width}px`);
            const dock = await browser.evaluate(`(()=>{const bar=document.querySelector('[data-testid="mobile-booking-jump-bar"]');return{exists:!!bar,visible:!!bar&&getComputedStyle(bar).display!=='none',marker:document.body.dataset.mobileBookingDock==='true'}})()`);
            assert.equal(dock.visible, width < 1024, `The demand-listing date shortcut follows the normal responsive booking layout at ${width}px: ${JSON.stringify(dock)}`);
            if (width < 1024) assert.equal(dock.marker, true, `The Gaffer dock accounts for the mobile date shortcut at ${width}px`);
          } else {
            assert(metrics.booking?.width > 0, `Date booking controls render at ${width}px`);
          }
          if (!isMarketingDetail && width < 1024) {
            assert(await browser.evaluate(`!!document.querySelector('[data-testid="mobile-booking-jump-bar"]')`), `The date shortcut stays reachable below desktop width at ${width}px`);
            for (let attempt = 0; attempt < 20 && !await browser.evaluate(`document.body.dataset.mobileBookingDock==='true'`); attempt++) await wait(25);
            const dock = await browser.evaluate(`(()=>{const bar=document.querySelector('[data-testid="mobile-booking-jump-bar"]'),launcher=document.querySelector('[data-testid="fixture-gaffer-launcher"]'),trigger=document.querySelector('[data-testid="mobile-gaffer-trigger"]'),panel=document.querySelector('[data-testid="fixture-gaffer-panel"]'),box=e=>{const r=e?.getBoundingClientRect();return r&&{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};return{marker:document.body.dataset.mobileBookingDock==='true',width:innerWidth,scrollWidth:document.documentElement.scrollWidth,bar:box(bar),launcher:box(launcher),launcherDisplay:getComputedStyle(launcher).display,trigger:box(trigger),panel:box(panel)}})()`);
            assert(dock.marker && dock.bar && dock.launcher && dock.trigger, `The product page activates the inline Gaffer entry point at ${width}px: ${JSON.stringify(dock)}`);
            assert.equal(dock.launcherDisplay, "none", `The floating Gaffer button is suppressed while the product dock is visible at ${width}px: ${JSON.stringify(dock)}`);
            assert(dock.trigger.height >= 44 && dock.trigger.left >= 0 && dock.trigger.right <= width, `Inline Gaffer remains an accessible touch target at ${width}px: ${JSON.stringify(dock)}`);
            await browser.evaluate(`window.__gafferDockTriggered=false;window.addEventListener('dbc:open-gaffer-chat',()=>{window.__gafferDockTriggered=true;const panel=document.querySelector('[data-testid="fixture-gaffer-panel"]');panel.hidden=false;panel.style.display='flex'},{once:true});document.querySelector('[data-testid="mobile-gaffer-trigger"]').click()`);
            assert.equal(await browser.evaluate(`window.__gafferDockTriggered`), true, `The inline Gaffer button opens the shared chat entry point at ${width}px`);
            const openDock = await browser.evaluate(`(()=>{const bar=document.querySelector('[data-testid="mobile-booking-jump-bar"]'),panel=document.querySelector('[data-testid="fixture-gaffer-panel"]'),input=document.querySelector('[data-testid="fixture-gaffer-input"]'),send=document.querySelector('[data-testid="fixture-gaffer-send"]'),b=bar.getBoundingClientRect(),p=panel.getBoundingClientRect(),i=input.getBoundingClientRect(),s=send.getBoundingClientRect();return{panel:{left:p.left,right:p.right,top:p.top,bottom:p.bottom,height:p.height},input:{left:i.left,right:i.right,top:i.top,bottom:i.bottom,width:i.width,height:i.height},send:{left:s.left,right:s.right,top:s.top,bottom:s.bottom,width:s.width,height:s.height},bar:{left:b.left,right:b.right,top:b.top,bottom:b.bottom},scrollWidth:document.documentElement.scrollWidth}})()`);
            assert(openDock.panel.bottom <= openDock.bar.top + 1 && openDock.panel.left >= -1 && openDock.panel.right <= width + 1 && openDock.scrollWidth <= width, `The open Gaffer popup clears the sticky booking bar and stays inside ${width}px: ${JSON.stringify(openDock)}`);
            assert(openDock.panel.height <= Math.min(0.52 * 844, 420) + 2, `The open Gaffer popup remains compact at ${width}px: ${JSON.stringify(openDock)}`);
            assert(openDock.input.width >= 120 && openDock.input.height >= 38 && openDock.input.bottom <= openDock.bar.top, `Gaffer message field stays comfortably usable above the booking CTA at ${width}px: ${JSON.stringify(openDock)}`);
            assert(openDock.send.width >= 40 && openDock.send.height >= 40 && openDock.send.bottom <= openDock.bar.top, `Gaffer send control stays usable above the booking CTA at ${width}px: ${JSON.stringify(openDock)}`);
            console.log(`GAFFER DOCK ${width}px ${JSON.stringify(openDock)}`);
            const dockShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
            fs.writeFileSync(path.join(out, `detail-${width}-gaffer-dock-pass-1.png`), Buffer.from(dockShot.data, "base64"));
            await browser.evaluate(`(()=>{const panel=document.querySelector('[data-testid="fixture-gaffer-panel"]');panel.hidden=true;panel.style.display='none'})()`);
            if (width < 768) {
              const initial = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
              fs.writeFileSync(path.join(out, `detail-${width}-initial-photo.png`), Buffer.from(initial.data, "base64"));
              assert(await browser.evaluate(`document.querySelectorAll('[aria-label="Next product photo"]').length===1`), `Touch photo navigation appears on phones at ${width}px`);
              await browser.evaluate(`document.querySelector('[aria-label="Next product photo"]').click()`);
              for (let attempt = 0; attempt < 30 && !await browser.evaluate(`(() => {const image=[...document.querySelectorAll("img")].find(item=>item.alt.includes("ARRI Alexa"));return image&&image.complete&&image.naturalWidth>0})()`); attempt++) await wait(50);
              assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Photo 2 of 2"]').getAttribute('aria-pressed')`), "true", `Photo selection advances and synchronizes its thumbnail at ${width}px`);
              for (let pass = 1; pass <= 4; pass++) {
                await wait(350);
                const galleryState = await browser.evaluate(`(() => {const buttons=[...document.querySelectorAll('[aria-label^="Photo "]')];return buttons.map(button=>({pressed:button.getAttribute('aria-pressed')==='true',visualSelected:button.classList.contains('ring-2')&&button.classList.contains('ring-accent-400'),opacity:Number(getComputedStyle(button).opacity)}));})()`);
                assert.equal(galleryState.filter(button=>button.pressed).length, 1, `Exactly one thumbnail is selected at ${width}px, visual pass ${pass}: ${JSON.stringify(galleryState)}`);
                assert.deepEqual(galleryState.map(button=>button.visualSelected), galleryState.map(button=>button.pressed), `The visible orange thumbnail ring matches the selected photo at ${width}px, visual pass ${pass}: ${JSON.stringify(galleryState)}`);
                assert(galleryState.find(button=>button.pressed).opacity >= .99, `Selected thumbnail reaches full opacity at ${width}px, visual pass ${pass}: ${JSON.stringify(galleryState)}`);
                const stateScreenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
                fs.writeFileSync(path.join(out, `detail-${width}-gallery-pass-${pass}.png`), Buffer.from(stateScreenshot.data, "base64"));
                const next = pass % 2 === 1;
                await browser.evaluate(`document.querySelector('[aria-label="${next ? "Previous" : "Next"} product photo"]').click()`);
              }
              await wait(350);
              const finalGalleryState = await browser.evaluate(`(() => {const buttons=[...document.querySelectorAll('[aria-label^="Photo "]')];return buttons.map(button=>({pressed:button.getAttribute('aria-pressed')==='true',visualSelected:button.classList.contains('ring-2')&&button.classList.contains('ring-accent-400')}));})()`);
              assert.deepEqual(finalGalleryState.map(button=>button.visualSelected), finalGalleryState.map(button=>button.pressed), `The final gallery thumbnail style agrees with its accessible state at ${width}px: ${JSON.stringify(finalGalleryState)}`);
              const galleryBox = await browser.evaluate(`(()=>{const r=document.querySelector('[data-testid="product-photo-gallery"]').getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom}})()`);
              const touch = (type, x, y) => browser.cmd("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1, radiusX: 1, radiusY: 1, force: 1 }] });
              const midY = (galleryBox.top + galleryBox.bottom) / 2;
              await touch("touchStart", galleryBox.right - 45, midY);
              await touch("touchMove", galleryBox.left + 35, midY + 2);
              await touch("touchEnd", 0, 0);
              await wait(80);
              assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Photo 1 of 2"]').getAttribute('aria-pressed')`), "true", `A left swipe advances the photo at ${width}px`);
              await touch("touchStart", galleryBox.left + 35, midY);
              await touch("touchMove", galleryBox.right - 45, midY + 1);
              await touch("touchEnd", 0, 0);
              await wait(80);
              assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Photo 2 of 2"]').getAttribute('aria-pressed')`), "true", `A right swipe returns to the previous photo at ${width}px`);
              await touch("touchStart", (galleryBox.left + galleryBox.right) / 2, midY - 25);
              await touch("touchMove", (galleryBox.left + galleryBox.right) / 2 + 2, midY + 35);
              await touch("touchEnd", 0, 0);
              await wait(80);
              assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Photo 2 of 2"]').getAttribute('aria-pressed')`), "true", `A vertical scroll gesture leaves the selected photo unchanged at ${width}px`);
              assert(await browser.evaluate(`document.querySelector('[data-testid="mobile-booking-jump"]').getBoundingClientRect().height>=44`), `The booking shortcut is a comfortable touch target at ${width}px`);
              if (width === 320 || width === 390) {
                const bookingAction = await browser.evaluate(`(()=>{const button=document.querySelector('[data-testid="mobile-booking-jump"]'),r=button.getBoundingClientRect();return{label:button.innerText.trim(),height:r.height,width:r.width,whiteSpace:getComputedStyle(button).whiteSpace,scrollWidth:button.scrollWidth,clientWidth:button.clientWidth}})()`);
                assert.equal(bookingAction.whiteSpace, "nowrap", `The product booking action stays on one line at ${width}px: ${JSON.stringify(bookingAction)}`);
                assert(bookingAction.height >= 44 && bookingAction.width <= width, `The one-line booking action retains its touch target at ${width}px: ${JSON.stringify(bookingAction)}`);
              }
            }
          }
        }
        if (pathname === "/how-it-works") {
          assert.equal(metrics.steps.length, 4, `The mobile how-it-works page keeps all four steps at ${width}px`);
          assert(metrics.steps.every(box => box.left >= 0 && box.right <= width), `Every how-it-works step fits at ${width}px`);
          assert(metrics.howImageLoaded, `The real camera-team hero image loads at ${width}px: ${metrics.howImageSrc}`);
          assert(metrics.hasCheckoutTimes, `The page explains that exact handover times are selected at checkout at ${width}px`);
          assert(metrics.paidBookingReserves && metrics.confirmationGate, `Payment and any required verification gate confirmation at ${width}px`);
          assert(metrics.verificationDeadline, `The current verification deadline is clear at ${width}px`);
          assert(await browser.evaluate(`(()=>{const text=document.body.innerText;return text.includes("one-way delivery and return the kit to Trafalgar Square")&&text.includes("quotes delivery by postcode and kit size")&&!text.includes("within about 30 km")})()`), `Delivery options are accurate without a hard-coded service radius at ${width}px`);
          assert.equal(metrics.stepBackgrounds.length, 4, `All four process cards include real photographic panels at ${width}px`);
          assert(metrics.stepBackgrounds.every(source => source.includes("rental-flow-atlas-20261103-fixed.webp")), `Each process card uses the real production photo atlas at ${width}px`);
          assert.equal(new Set(metrics.stepPositions).size, 4, `Each process card shows its own image crop at ${width}px`);
          assert(metrics.policyVisible && metrics.currentCancellationRanges && metrics.currentCompanyCancellation, `The current three-window cancellation guide and company cancellation rule remain visible at ${width}px`);
          assert(await browser.evaluate(`document.body.innerText.includes("Trafalgar Square") && !/Waterstones|Grand Building|WC2N\\s*5EJ/i.test(document.body.innerText)`), `The pickup area is shown without the private meeting point at ${width}px`);
        }
        const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        fs.writeFileSync(path.join(out, `${pathname.slice(1)}-${width}.png`), Buffer.from(screenshot.data, "base64"));
        if (pathname === "/how-it-works" && (width === 390 || width === 1440)) {
          const contentHeight = await browser.evaluate("document.documentElement.scrollHeight");
          for (let top = 0; top < contentHeight; top += 600) {
            await browser.evaluate(`window.scrollTo({top: ${top}, behavior: "instant"})`);
            await wait(120);
          }
          await wait(500);
          assert.equal(await browser.evaluate(`document.querySelectorAll('[data-reveal-pending="true"]').length`), 0, `Every reveal section becomes visible after a full scroll pass at ${width}px`);
          await browser.evaluate("window.scrollTo({top: 0, behavior: 'instant'})");
          await wait(250);
          const layout = await browser.cmd("Page.getLayoutMetrics");
          const size = layout.cssContentSize;
          const fullPage = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: size.width, height: size.height, scale: 1 } });
          fs.writeFileSync(path.join(out, `how-it-works-${width}-full.png`), Buffer.from(fullPage.data, "base64"));
        }
        console.log(`${pathname} ${width}px ${JSON.stringify({ scrollWidth: metrics.scrollWidth, cardImageLoaded: metrics.cardImageLoaded, card: metrics.card, booking: metrics.booking, steps: metrics.steps.length })}`);
      }
    }
    for (const width of [320, 390, 768]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 740, deviceScaleFactor: 1, mobile: width < 600 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/detail?cookie-audit` });
      for (let attempt=0; attempt<100 && !await browser.evaluate(`!!document.querySelector('[data-testid="cookie-consent-container"]') && !!document.querySelector('[data-testid="mobile-booking-jump-bar"]')`); attempt++) await wait(50);
      const state=await browser.evaluate(`(()=>{const notice=document.querySelector('[data-testid="cookie-consent-container"]').getBoundingClientRect(),dock=document.querySelector('[data-testid="mobile-booking-jump-bar"]').getBoundingClientRect(),button=document.querySelector('[data-testid="mobile-booking-jump"]').getBoundingClientRect();return {noticeTop:notice.top,noticeBottom:notice.bottom,dockTop:dock.top,buttonHit:document.elementFromPoint(button.left+button.width/2,button.top+button.height/2)?.closest('[data-testid="mobile-booking-jump"]')!==null}})()`);
      assert(state.noticeTop >= 0 && state.noticeBottom <= state.dockTop && state.buttonHit, `Real listing dock and consent remain accessible at ${width}px: ${JSON.stringify(state)}`);
      fs.writeFileSync(path.join(out, `detail-cookie-dock-${width}.png`), Buffer.from((await browser.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
      await browser.evaluate(`document.querySelector('[data-testid="cookie-consent-container"] button').click()`);
      assert.equal(await browser.evaluate(`window.applied`), "denied");
    }
    for (const width of [320, 390]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 3, mobile: true });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/detail?start=2027-11-06&end=2027-11-07` });
      await wait(900);
      const selectedDateAction = await browser.evaluate(`(()=>{const button=document.querySelector('[data-testid="mobile-booking-jump"]'),r=button.getBoundingClientRect();return{label:button.innerText.trim(),height:r.height,width:r.width,whiteSpace:getComputedStyle(button).whiteSpace,left:r.left,right:r.right}})()`);
      assert.equal(selectedDateAction.label, width === 320 ? "Review & add" : "Review price & add", `Date-selected action uses the appropriate short mobile label at ${width}px: ${JSON.stringify(selectedDateAction)}`);
      assert.equal(selectedDateAction.whiteSpace, "nowrap", `Selected-date action stays on one line at ${width}px: ${JSON.stringify(selectedDateAction)}`);
      assert(selectedDateAction.height >= 44 && selectedDateAction.left >= 0 && selectedDateAction.right <= width, `Selected-date action remains a usable in-bounds target at ${width}px: ${JSON.stringify(selectedDateAction)}`);
      const selectedScreenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(path.join(out, `detail-${width}-selected-dates.png`), Buffer.from(selectedScreenshot.data, "base64"));
    }
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/detail?marketing=1`});
    for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="fixture-booking-panel"]')`);attempt++)await wait(50);
    await wait(900);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="fixture-booking-panel"]')`),true,'A demand listing keeps the normal date and add path');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="gear-detail-alternatives"]')`),false,'A demand listing does not force the renter to choose a replacement before the basket');
    assert.doesNotMatch(await browser.evaluate("document.querySelector('main').innerText"), /marketing listing|display only|register interest|not available to book directly/i);
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/card?marketing=1`});
    for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('.gear-card')`);attempt++)await wait(50);
    const marketingCard = await browser.evaluate(`document.querySelector('.gear-card').innerText`);
    assert.match(marketingCard, /£240[\s\S]*Choose dates/);
    assert.doesNotMatch(marketingCard, /marketing listing|display only|register interest/i);
    assert.doesNotMatch(marketingCard, /marketing listing|display only|register interest/i);
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/card?unknown-bookable=1`});
    for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('.gear-card')`);attempt++)await wait(50);
    const unknownBookabilityCard=await browser.evaluate(`document.querySelector('.gear-card').innerText`);
    assert.match(unknownBookabilityCard,/£240[\s\S]*Choose dates/,'A listing with no explicit bookable flag matches detail-page behavior and keeps the date flow');
    console.log(`PASS GearCard, product details, and how-it-works across phone/tablet/desktop viewports. Screenshots: ${out}`);
  } finally {
    if (browser) { browser.close(); await fetch(`${process.env.DBC_CDP_URL}/json/close/${browser.tabId}`).catch(() => {}); }
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

main().catch(error => { console.error(error.stack ?? error); process.exitCode = 1; });
