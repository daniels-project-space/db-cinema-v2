const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const root = path.resolve(__dirname, "..");
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const { formatRate, quote } = require("./lib/rentalTestHarness.cjs").load("src/lib/pricing.ts");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const listings = [
  { _id: "camera-sony-fx3", slug: "sony-fx3", title: "Sony FX3 cinema camera", category: "Cameras", itemType: "camera-body", isPackage: false, heroImage: "/arri-deconstruct-poster.jpg", imageSources: ["/images/home/maintained-cinema-gear-20261028.webp"], pricing: { daily: 150, day3: 130, day7: 110 }, depositAmount: 50, minimumRentalDays: 1, displayOnly: false, bookable: true },
  { _id: "lens-sony-2470", slug: "sony-24-70-lens", title: "Sony 24-70mm f2.8 GM Zoom Lens | E Mount Mirrorless Lens Aputure Nanlite Camera", expectedTitle: "Sony 24–70mm f/2.8 GM Zoom Lens", category: "Lenses", itemType: "lens", isPackage: false, heroImage: "/images/home/maintained-cinema-gear-20261028.webp", imageSources: ["/arri-deconstruct-poster.jpg"], pricing: { daily: 70, day3: 60, day7: 50 }, depositAmount: 20, minimumRentalDays: 1, displayOnly: false, bookable: true },
  { _id: "lens-canon-2470", slug: "canon-24-70-lens", title: "Canon 24–70mm f/2.8 L lens", category: "Lenses", itemType: "lens", isPackage: false, heroImage: "/arri-deconstruct-poster.jpg", imageSources: ["/images/home/maintained-cinema-gear-20261028.webp"], pricing: { daily: 55, day3: 48, day7: 42 }, depositAmount: 20, minimumRentalDays: 1, displayOnly: false, bookable: true },
  { _id: "light-nanlite-30x", slug: "nanlite-pavotube-30x", title: "Nanlite PavoTube 30X II light kit", category: "Lighting", itemType: "lighting", isPackage: false, heroImage: "/images/home/maintained-cinema-gear-20261028.webp", imageSources: ["/arri-deconstruct-poster.jpg"], pricing: { daily: 95, day3: 85, day7: 75 }, depositAmount: 50, minimumRentalDays: 1, displayOnly: false, bookable: true },
  { _id: "audio-rode-ntg", slug: "rode-ntg", title: "RØDE NTG microphone kit", category: "Audio", itemType: "audio", isPackage: false, heroImage: "/arri-deconstruct-poster.jpg", imageSources: ["/images/home/maintained-cinema-gear-20261028.webp"], pricing: { daily: 45, day3: 40, day7: 35 }, depositAmount: 20, minimumRentalDays: 1, displayOnly: false, bookable: true },
  { _id: "package-sony-crew", slug: "sony-fx3-camera-kit", title: "Sony FX3 complete camera kit", category: "Packages", itemType: "package", isPackage: true, heroImage: "/images/home/maintained-cinema-gear-20261028.webp", imageSources: ["/arri-deconstruct-poster.jpg"], pricing: { daily: 280, day3: 240, day7: 210 }, depositAmount: 100, minimumRentalDays: 1, displayOnly: false, bookable: true },
];

const categories = ["Cameras", "Lenses", "Lighting", "Audio", "Packages"].map(name => ({ name, count: listings.filter(item => item.category === name).length }));
const aliases = new Map([
  ["next/link", `import React from "react";export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`],
  ["next/navigation", `import React from "react";export function useSearchParams(){const search=React.useSyncExternalStore(cb=>{window.addEventListener('popstate',cb);return()=>window.removeEventListener('popstate',cb)},()=>window.location.search,()=>window.location.search);return new URLSearchParams(search)}export function useRouter(){return{push(url){window.history.pushState({},'',url);window.dispatchEvent(new PopStateEvent('popstate'))},replace(url){window.history.replaceState({},'',url);window.dispatchEvent(new PopStateEvent('popstate'))}}}`],
  ["convex/react", `export function useQuery(ref,args){const key=String(ref),items=window.__listings??[];window.__catalogCalls?.push({key,args});if(key==='catalog.categories')return window.__categories;if(key==='catalog.bestSellers')return[];if(key==='catalog.byItemType'){if(args==='skip')return undefined;const fault=new URLSearchParams(location.search).get('kit-preview-read');if(fault&&!args.readAttempt){if(fault==='error')throw Error('Private kit preview fault');return undefined;}return items.filter(item=>item.active!==false&&!item.suppressed&&args.types.includes(item.itemType));}if(key==='catalog.listingsByIds')return args==='skip'?undefined:items.filter(item=>item.active!==false&&!item.suppressed&&args?.ids?.includes(item._id));if(key==='catalog.listListingCards'){if(args==='skip')return undefined;if(window.__gearReadFailure&&args.search==='red'&&!args.readAttempt){if(window.__gearReadFailure==='stalled')return undefined;throw Error('Private fixture catalogue failure');}return items.filter(item=>item.active!==false&&!item.suppressed&&(!args?.category||item.category===args.category)&&(!args?.search||item.title.toLowerCase().includes(args.search.toLowerCase())))}if(key==='catalog.getListingBySlug'){if(args==='skip'||!args?.slug)return undefined;return items.find(item=>item.slug===args.slug)??null}return undefined}export function useQueries(requests){return Object.fromEntries(Object.entries(requests).map(([key,{query,args}])=>{try{return[key,useQuery(query,args)]}catch(error){return[key,error]}}))}const track=async value=>{window.__analytics.push(value)};export function useMutation(){return track}`],
  ["@cvx/_generated/api", `export const api=new Proxy({}, {get:(_,namespace)=>new Proxy({}, {get:(_,name)=>String(namespace)+'.'+String(name)})})`],
  ["@/components/gaffer/GafferFocus", `export function useGafferFocus(){return{focusedId:null,suggestedIds:window.__suggestedIds??[]}}`],
  ["@/components/account/AccountProvider", `export function useAccount(){return{me:null,toggleFavorite(){}}}`],
  ["@/components/SmartImage", `import React from 'react';export function SmartImage({src,fallbackSources=[],alt='',className='',imgClassName='',fit='contain',loading='lazy'}){return <div className={'relative overflow-hidden bg-charcoal-800 '+className}>{src?<img src={src} alt={alt} loading={loading} style={{objectFit:fit}} className={'absolute inset-0 h-full w-full '+imgClassName}/>:<img src={fallbackSources[0]} alt={alt} className='h-full w-full object-contain'/>}</div>}`],
  ["@/components/icons", `import React from 'react';const make=(label)=>props=><svg {...props} viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' aria-label={label}><circle cx='10' cy='10' r='6'/><path d='m14.5 14.5 5 5'/></svg>;export const IconSearch=make('Search'),IconHeart=()=>null,IconCheck=()=>null`],
  ["@/components/AssemblyShowcase", `import React from 'react';export const assemblyShowcaseListingTypes=['camera-body','lens','light','wireless-mic'];export function AssemblyShowcase({listings,loading}){return <section data-testid='assembly-showcase' data-loading={loading} data-ids={listings.map(item=>item._id).join(',')} className='mx-auto mt-4 max-w-6xl rounded-xl border border-white/10 p-4 text-xs text-white/50'>Build a kit from compatible gear</section>}`],
  ["@/components/HireProfessionals", `export function HireProfessionals(){return null}`],
  ["@/components/ShootBundles", `export function ShootBundles(){return null}`],
  ["@/components/GafferBundleBuilder", `export function GafferBundleBuilder(){return null}`],
  ["@/components/cart/CartProvider", "export function useCart(){return {items:[],count:0,open(){},close(){},addAsync:async()=>{}}}"],
  ["@/components/SiteHeader", `import React from 'react';export function SiteHeader(){const[open,setOpen]=React.useState(false);return <><header className='sticky top-0 z-40 flex min-h-[68px] items-center justify-between border-b border-white/10 bg-black px-3 py-3 text-sm text-white sm:px-4'><a href='/' className='shrink-0 font-semibold'>DB CINEMA</a><nav className='ml-auto flex shrink-0 items-center gap-2 sm:gap-2.5'><div className='hidden items-center gap-4 md:flex'><a href='/gear'>Gear</a><a href='/guides'>Guides</a><a href='/contact'>Contact</a></div><a href='/account' aria-label='Account' className='grid h-10 w-10 place-items-center rounded-full border border-white/10'>A</a><button type='button' aria-label='Open kit' className='min-h-11 rounded-full border border-white/10 px-3'>Kit</button><button type='button' aria-label='Open menu' aria-expanded={open} onClick={()=>setOpen(!open)} className='h-11 w-11 rounded-full border border-white/10'>☰</button></nav></header>{open&&<nav aria-label='Mobile menu' className='absolute right-3 top-16 z-50 grid gap-3 rounded-xl border border-white/10 bg-black p-4 md:hidden'><a href='/gear'>Gear</a><a href='/membership'>Subscriptions</a><a href='/how-it-works'>How it works</a></nav>}</>}`],
  ["@/components/Reveal", `import React from 'react';export function Reveal({children,className='',delay=0}){return <div className={className} style={{transitionDelay:delay+'ms'}}>{children}</div>}`],
  ["@/components/CategoryIcon", `import React from 'react';export function CategoryIcon({name,className=''}){return <svg aria-hidden='true' viewBox='0 0 24 24' className={className} fill='none' stroke='currentColor' strokeWidth='1.5'><circle cx='12' cy='12' r='8'/><path d='M4 12h16'/></svg>}`],
  ["@/lib/session", `export function getSessionId(){return'catalog-mobile-fixture'}`],
  ["@/lib/pricing", `export { money, formatRate, quote } from ${JSON.stringify(path.join(root, "src/lib/pricing.ts"))}`],
]);

const plugin = {
  name: "gear-catalogue-mobile-route",
  setup(build) {
    for (const [specifier, contents] of aliases) {
      const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      build.onResolve({ filter: new RegExp("^" + escaped + "$") }, () => ({ path: specifier, namespace: "gear-catalogue-fixture" }));
      build.onLoad({ filter: /.*/, namespace: "gear-catalogue-fixture" }, args => ({ loader: "tsx", resolveDir: root, contents: aliases.get(args.path) }));
    }
  },
};

async function main() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-gear-catalogue-mobile-"));
  const result = await esbuild.build({ entryPoints: [path.join(root, "scripts/fixtures/gear-catalogue-route.tsx")], outfile: path.join(temp, "bundle.js"), bundle: true, platform: "browser", format: "iife", jsx: "automatic", tsconfig: path.join(root, "tsconfig.json"), plugins: [plugin], define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" } });
  const js = fs.readFileSync(path.join(temp, "bundle.js"), "utf8");
  assert(js.length > 20_000, "The actual GearCatalogueClient and GearCard are bundled into the route fixture");
  const css = await require("postcss")([require("@tailwindcss/postcss")({ base: root })]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const assets = new Map([
    ["/gear-loop.mp4", ["video/mp4", path.join(root, "public/gear-loop.mp4")]],
    ["/gear-loop-mobile.mp4", ["video/mp4", path.join(root, "public/gear-loop-mobile.mp4")]],
    ["/gear-loop.webm", ["video/webm", path.join(root, "public/gear-loop.webm")]],
    ["/gear-loop-mobile.webm", ["video/webm", path.join(root, "public/gear-loop-mobile.webm")]],
    ["/gear-loop-poster.jpg", ["image/jpeg", path.join(root, "public/gear-loop-poster.jpg")]],
    ["/arri-deconstruct-poster.jpg", ["image/jpeg", path.join(root, "public/arri-deconstruct-poster.jpg")]],
    ["/images/home/maintained-cinema-gear-20261028.webp", ["image/webp", path.join(root, "public/images/home/maintained-cinema-gear-20261028.webp")]],
  ]);
  let serveUndecodableMp4 = false;
  const mediaRanges = new Set();
  const undecodableMp4Requests = new Set();
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, "http://fixture.local").pathname;
    if (pathname === "/bundle.js") { res.setHeader("content-type", "text/javascript"); return res.end(js); }
    if (pathname === "/style.css") { res.setHeader("content-type", "text/css"); return res.end(css.css); }
    const asset = assets.get(pathname);
    if (asset) {
      if (serveUndecodableMp4 && asset[0] === "video/mp4") {
        const undecodable = Buffer.alloc(512);
        undecodableMp4Requests.add(pathname);
        res.writeHead(206, { "accept-ranges": "bytes", "content-type": asset[0], "content-range": `bytes 0-${undecodable.length - 1}/${undecodable.length}`, "content-length": undecodable.length });
        return res.end(undecodable);
      }
      const stat = fs.statSync(asset[1]);
      res.setHeader("accept-ranges", "bytes"); res.setHeader("content-type", asset[0]);
      if (req.headers.range) {
        const [startText, endText] = req.headers.range.replace(/bytes=/, "").split("-");
        const start = Number(startText);
        const end = endText ? Math.min(Number(endText), stat.size - 1) : stat.size - 1;
        res.writeHead(206, { "content-range": `bytes ${start}-${end}/${stat.size}`, "content-length": end - start + 1 });
        if (asset[0] === "video/webm") mediaRanges.add(pathname);
        return fs.createReadStream(asset[1], { start, end }).pipe(res);
      }
      res.setHeader("content-length",stat.size);return fs.createReadStream(asset[1]).pipe(res);
    }
    const blockScript = new URL(req.url, "http://fixture.local").searchParams.has("block-video")
      ? `<script>window.__allowGearVideo=false;window.__nativeGearPlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){if(!window.__allowGearVideo){const error=new Error('Autoplay blocked by test');error.name='NotAllowedError';return Promise.reject(error)}return window.__nativeGearPlay.apply(this,arguments)};const auto=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'autoplay');Object.defineProperty(HTMLMediaElement.prototype,'autoplay',{configurable:true,get(){return false},set(value){if(!value&&auto?.set)auto.set.call(this,false)}});const set=Element.prototype.setAttribute;Element.prototype.setAttribute=function(name,value){if(name.toLowerCase()==='autoplay'&&this instanceof HTMLMediaElement)return;return set.call(this,name,value)}</script>`
      : new URL(req.url, "http://fixture.local").searchParams.has("race-video")
        ? `<script>window.__nativeGearPlay=HTMLMediaElement.prototype.play;window.__gearPlayCount=0;HTMLMediaElement.prototype.play=function(){if(++window.__gearPlayCount===1)return new Promise((resolve,reject)=>{window.__rejectOldGearPlay=reject});return window.__nativeGearPlay.apply(this,arguments)}</script>`
        : "";
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/style.css"><style>html,body,#root{margin:0;min-height:100%;background:#08090a;color:#eee}button,input,select{font:inherit}</style></head><body><div id="root"></div>${blockScript}<script>window.__listings=${JSON.stringify(listings)};window.__categories=${JSON.stringify(categories)};window.__analytics=[];window.__catalogCalls=[];</script><script src="/bundle.js"></script></body></html>`;
    res.setHeader("content-type", "text/html"); res.end(html);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-gear-catalogue-chrome-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.DBC_CHROME_PATH || "/opt/google/chrome/chrome" })).chrome;
  let browser;
  try {
    let port;
    for (let attempt=0;attempt<100&&!port;attempt++){try{port=global.__dbcLaunch0.port}catch{await wait(100)}}
    assert(port,"Temporary Chromium starts");process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect("about:blank");await browser.cmd("Page.enable");await browser.cmd("Runtime.enable");
    const navigateToFreshDocument = async url => {
      const previousTimeOrigin = await browser.evaluate("performance.timeOrigin");
      await browser.cmd("Page.navigate",{url});
      for(let attempt=0;attempt<100;attempt++){
        const documentState=await browser.evaluate("({timeOrigin:performance.timeOrigin,url:location.href,readyState:document.readyState})");
        if(documentState.timeOrigin!==previousTimeOrigin&&documentState.url===url&&documentState.readyState==="complete")return;
        await wait(25);
      }
      throw new Error(`Navigation did not commit a fresh document: ${url}`);
    };
    browser.on(event=>{if(event.method==="Runtime.exceptionThrown")console.error("BROWSER",JSON.stringify(event.params).slice(0,700))});
    const out="/tmp/dbc-gear-catalogue-mobile";fs.mkdirSync(out,{recursive:true});
    if(process.env.DBC_GEAR_FILTER_KEYBOARD_ONLY==="1"){
      for(const width of [320,390]){
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:520,deviceScaleFactor:1,mobile:true});
        await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear`);
        const toggle='button[aria-controls="gear-refinements"]';
        for(let i=0;i<60&&!await browser.evaluate(`!!document.querySelector(${JSON.stringify(toggle)})`);i++)await wait(50);
        const press=async(key,code)=>{await browser.cmd("Input.dispatchKeyEvent",{type:"keyDown",key,code:key,windowsVirtualKeyCode:code,...(key==="Enter"?{text:"\r",unmodifiedText:"\r"}:{})});await browser.cmd("Input.dispatchKeyEvent",{type:"keyUp",key,code:key,windowsVirtualKeyCode:code});};
        await browser.evaluate(`document.querySelector(${JSON.stringify(toggle)}).focus()`);
        await press("Enter",13);
        await wait(100);
        const opened=await browser.evaluate(`({active:document.activeElement?.getAttribute('aria-label'),expanded:document.querySelector(${JSON.stringify(toggle)}).getAttribute('aria-expanded'),overflow:document.documentElement.scrollWidth>innerWidth})`);
        fs.writeFileSync(path.join(out,`filters-keyboard-${process.env.DBC_FILTERS_CAPTURE||'after'}-${width}.png`),Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.deepEqual(opened,{active:"Filter gear by brand",expanded:"true",overflow:false});
        await press("Escape",27);
        assert.deepEqual(await browser.evaluate(`(()=>{const toggle=document.querySelector(${JSON.stringify(toggle)});return {active:document.activeElement===toggle,expanded:toggle.getAttribute('aria-expanded')}})()`),{active:true,expanded:"false"});
        await browser.evaluate(`document.querySelector(${JSON.stringify(toggle)}).click()`);
        assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(toggle)}).getAttribute('aria-expanded')`),"true","Pointer activation still opens the disclosure");
      }
      console.log("PASS mobile catalogue filter keyboard focus, Escape return, pointer disclosure and width.");
      return;
    }
    if(process.env.DBC_GEAR_KIT_PREVIEW_RETRY_ONLY==="1"){
      await browser.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?150:ms,...args);`});
      for(const [width,fault] of [[320,"error"],[1440,"silent"]]){
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear?q=sony&kit-preview-read=${fault}`);
        const section="document.getElementById('ai-item-assembly')";
        const retry=`${section}?.querySelector('button')`;
        for(let i=0;i<80&&!await browser.evaluate(`${retry}?.textContent==='Retry kit preview'`);i++)await wait(30);
        assert.deepEqual(await browser.evaluate(`(() => {
          const button=${retry};button.scrollIntoView({block:'center',behavior:'instant'});
          const box=button.getBoundingClientRect();
          return {cards:document.querySelectorAll('.gear-card').length,link:${section}.querySelector('a').getAttribute('href'),fits:box.left>=0&&box.right<=innerWidth&&box.height>=44};
        })()`),{cards:3,link:'/assemble',fits:true});
        fs.writeFileSync(path.join(out,`kit-preview-retry-${width}.png`),Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await browser.evaluate(`${retry}.focus()`);
        await browser.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:String.fromCharCode(13)});
        await browser.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        for(let i=0;i<80&&!await browser.evaluate(`!!${section}.querySelector('[data-testid=assembly-showcase]')`);i++)await wait(30);
        assert(await browser.evaluate(`${section}.querySelector('[data-testid=assembly-showcase]')?.dataset.loading==='false'&&document.activeElement===${section}`));
        assert(await browser.evaluate(`window.__catalogCalls.some(call=>call.key==='catalog.byItemType'&&call.args?.readAttempt===1)`));
      }
      console.log("PASS Gaffer kit preview retries keep catalogue results usable at 320px and 1440px.");
      return;
    }
    for(const [width,height] of [[320,640],[390,844],[430,932],[768,900],[1024,900],[1280,900],[1440,900]]){
      await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<768});

      await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear`);
      for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('[data-gaffer-ready="true"]')`);attempt++)await wait(50);
      for(let attempt=0;attempt<40&&!await browser.evaluate(`(()=>{const v=document.querySelector('video');return v&&v.readyState>=2&&v.currentTime>.2&&!v.paused})()`);attempt++)await wait(50);
      const geometry=await browser.evaluate(`(()=>{const banner=document.querySelector('main')?.previousElementSibling,toolbar=document.querySelector('#gear-toolbar'),cards=[...document.querySelectorAll('.gear-card')],filters=document.querySelector('#gear-refinements'),rail=document.querySelector('[role="group"][aria-label="Gear categories"]'),tabs=[...rail.querySelectorAll('button')],video=document.querySelector('video');const box=e=>{const r=e?.getBoundingClientRect();return r&&{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,banner:box(banner),toolbar:box(toolbar),cardCount:cards.length,cards:cards.map(box),rail:box(rail),railScroll:{clientWidth:rail.clientWidth,scrollWidth:rail.scrollWidth,scrollLeft:rail.scrollLeft},edgeHints:{left:rail.classList.contains('gear-category-rail--more-left'),right:rail.classList.contains('gear-category-rail--more-right')},tabBoxes:tabs.map(box),video:video&&{src:video.currentSrc,paused:video.paused,time:video.currentTime,muted:video.muted,loop:video.loop,autoplay:video.autoplay,poster:video.poster},manualPlayUi:[...document.querySelectorAll('button,a')].some(control=>/play\s+(the\s+)?(gear page\s+)?film/i.test(control.textContent+' '+(control.getAttribute('aria-label')||''))),filtersDisplay:getComputedStyle(filters).display,search:document.querySelector('input[placeholder="Search gear…"]')?.value,resetButtons:[...document.querySelectorAll('button')].filter(b=>/Clear filters|Reset/.test(b.textContent)).map(b=>b.textContent.trim())}})()`);
      assert(geometry.scrollWidth<=width,`The actual catalog component fits ${width}px: ${JSON.stringify(geometry)}`);
      assert(await browser.evaluate(`!!document.querySelector('a[href="/"]')&&!!document.querySelector('button[aria-label="Open menu"]')`),`The mobile header keeps logo and menu controls visible at ${width}px`);
      assert(geometry.cardCount===6,`All real GearCard components render in the actual catalog at ${width}px`);
      assert(geometry.video&&!geometry.video.paused&&geometry.video.time>.1&&geometry.video.muted&&geometry.video.loop&&geometry.video.autoplay,`The visible gear banner auto-plays muted and loops without user action at ${width}px: ${JSON.stringify(geometry.video)}`);
      assert.equal(geometry.manualPlayUi,false,`No manual “Play the film” control appears at ${width}px`);
      if(width<360) assert(geometry.cards.every(card=>card.width>=135),`Very narrow phones retain usable compact listing cards at ${width}px: ${JSON.stringify(geometry.cards)}`);
      else if(width<600) assert(geometry.cards.every(card=>card.width>=140&&card.width<=200),`Wider phones use compact two-column listing cards without squeezing text at ${width}px: ${JSON.stringify(geometry.cards)}`);
      assert.equal(await browser.evaluate(`document.querySelector('.gear-card .font-mono')`),null,`Clean catalogue cards omit the weekly price at ${width}px`);
      assert.match(await browser.evaluate(`document.querySelector('.gear-card')?.innerText ?? ''`), /£\d/, `Clean catalogue cards still show the daily rate at ${width}px`);
      if(width<640){
        for(let attempt=0;attempt<40&&!await browser.evaluate(`!!document.querySelector('[aria-label="More gear categories"]')`);attempt++)await wait(20);
        assert(await browser.evaluate(`(()=>{const rail=document.querySelector('[aria-label="Gear categories"]'),more=document.querySelector('[aria-label="More gear categories"]'),previous=document.querySelector('[aria-label="Previous gear categories"]'),tabs=[...rail.querySelectorAll('button')];return !!more&&!more.disabled&&previous.disabled&&tabs.filter(tab=>tab.getAttribute('aria-pressed')==='true').length===1&&!tabs[3].className.includes('ring-amber')})()`),`Only the selected category is highlighted and scrolling is discoverable at ${width}px`);
        await browser.evaluate(`document.querySelector('[aria-label="More gear categories"]').click()`);
        for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('[aria-label="Gear categories"]').scrollLeft>10`);attempt++)await wait(25);
        assert(await browser.evaluate(`!document.querySelector('[aria-label="Previous gear categories"]').disabled`),`Previous becomes available after scrolling at ${width}px`);
        await wait(1200); // Let the browser finish the smooth category scroll before resetting the fixture.
        await browser.evaluate(`(()=>{const rail=document.querySelector('[aria-label="Gear categories"]');rail.style.scrollSnapType='none';rail.scrollTo({left:0,behavior:'instant'})})()`);
        for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('[aria-label="Gear categories"]').scrollLeft<=4`);attempt++)await wait(25);
        for(let attempt=0;attempt<40&&!await browser.evaluate(`(()=>{const rail=document.querySelector('[role="group"][aria-label="Gear categories"]');return rail?.classList.contains('gear-category-rail--more-right')&&!rail.classList.contains('gear-category-rail--more-left')})()`);attempt++)await wait(20);
        geometry.edgeHints=await browser.evaluate(`(()=>{const rail=document.querySelector('[role="group"][aria-label="Gear categories"]');return{left:rail.classList.contains('gear-category-rail--more-left'),right:rail.classList.contains('gear-category-rail--more-right')}})()`);
        await browser.evaluate(`document.querySelector('[aria-label="Gear categories"]').style.scrollSnapType=''`);
        assert(geometry.rail.left>=0&&geometry.rail.right<=width&&geometry.rail.height<=56,`Phone category rail stays inside the viewport and uses one compact row at ${width}px: ${JSON.stringify(geometry.rail)}`);
        assert(geometry.railScroll.scrollWidth>geometry.railScroll.clientWidth,`Phone categories remain horizontally scrollable at ${width}px`);
        assert(!geometry.edgeHints.left&&geometry.edgeHints.right,`The initial row signals more categories at the right edge only at ${width}px: ${JSON.stringify({...geometry.edgeHints,railScroll:geometry.railScroll})}`);
        assert(geometry.tabBoxes.every(box=>box.height>=44),`Every phone category keeps a 44px touch target at ${width}px`);
        assert(geometry.toolbar.height<195,`One category row and its accessible navigation stay compact at ${width}px: ${geometry.toolbar.height}`);
        assert.equal(geometry.filtersDisplay,"none",`Secondary filters stay in the mobile Filters sheet until opened at ${width}px`);
        const initialShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`catalog-${width}x${height}-initial.png`),Buffer.from(initialShot.data,"base64"));

        const categories=await browser.evaluate(`(()=>{const rail=document.querySelector('[role="group"][aria-label="Gear categories"]'),buttons=[...rail.querySelectorAll('button')],last=buttons.at(-1);rail.scrollLeft=rail.scrollWidth;const end=last.getBoundingClientRect();const box=rail.getBoundingClientRect();return{left:end.left,right:end.right,railLeft:box.left,railRight:box.right,scrollLeft:rail.scrollLeft,maxScroll:rail.scrollWidth-rail.clientWidth}})()`);
        assert(categories.left>=geometry.rail.left-1&&categories.right<=geometry.rail.right+1&&categories.scrollLeft>0,`A touch swipe can reach the final category without page overflow at ${width}px: ${JSON.stringify(categories)}`);
        for(let attempt=0;attempt<30&&!await browser.evaluate(`(()=>{const rail=document.querySelector('[role="group"][aria-label="Gear categories"]');return rail.classList.contains('gear-category-rail--more-left')&&!rail.classList.contains('gear-category-rail--more-right')})()`);attempt++)await wait(20);
        assert.equal(await browser.evaluate(`(()=>{const rail=document.querySelector('[role="group"][aria-label="Gear categories"]');return{left:rail.classList.contains('gear-category-rail--more-left'),right:rail.classList.contains('gear-category-rail--more-right')}})()`).then(state=>state.left&&!state.right),true,`The edge fade moves to the left after scrolling to the final category at ${width}px`);
        const endShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`catalog-${width}-categories-end.png`),Buffer.from(endShot.data,"base64"));
        await browser.evaluate(`(()=>{const rail=document.querySelector('[role="group"][aria-label="Gear categories"]'),buttons=[...rail.querySelectorAll('button')];rail.scrollLeft=0;buttons[0].focus();buttons[0].dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))})()`);
        for(let attempt=0;attempt<80&&!await browser.evaluate(`(()=>{const rail=document.querySelector('[role="group"][aria-label="Gear categories"]'),last=rail.querySelectorAll('button')[5],r=last.getBoundingClientRect(),box=rail.getBoundingClientRect();return document.activeElement===last&&r.left>=box.left+3&&r.right<=box.right-3})()`);attempt++)await wait(20);
        const keyboard=await browser.evaluate(`(()=>{const rail=document.querySelector('[role="group"][aria-label="Gear categories"]'),buttons=[...rail.querySelectorAll('button')],r=buttons.at(-1).getBoundingClientRect(),box=rail.getBoundingClientRect();return{focused:document.activeElement===buttons.at(-1),left:r.left,right:r.right,railLeft:box.left,railRight:box.right,scrollLeft:rail.scrollLeft}})()`);
        assert(keyboard.focused&&keyboard.left>=keyboard.railLeft-1&&keyboard.right<=keyboard.railRight+1,`Keyboard End focuses and reveals the last phone category at ${width}px: ${JSON.stringify(keyboard)}`);
        assert(keyboard.left>=keyboard.railLeft+3&&keyboard.right<=keyboard.railRight-3,`Keyboard focus keeps a visible inset around the last pill at ${width}px: ${JSON.stringify(keyboard)}`);
        const keyboardShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`catalog-${width}-keyboard-end.png`),Buffer.from(keyboardShot.data,"base64"));
        await browser.evaluate(`(()=>{const rail=document.querySelector('[role="group"][aria-label="Gear categories"]'),buttons=[...rail.querySelectorAll('button')];buttons.at(-1).dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))})()`);
        for(let attempt=0;attempt<40&&!await browser.evaluate(`(()=>{const rail=document.querySelector('[role="group"][aria-label="Gear categories"]'),first=rail.querySelector('button'),r=first.getBoundingClientRect(),box=rail.getBoundingClientRect();return document.activeElement===first&&r.left>=box.left-1&&r.right<=box.right+1})()`);attempt++)await wait(20);
        assert.equal(await browser.evaluate(`document.activeElement===document.querySelector('[aria-label="Browse All, 6 items"]')`),true,`Keyboard Home returns focus to All at ${width}px`);
        await browser.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`);
        assert.equal(await browser.evaluate(`document.activeElement===document.querySelector('[aria-label="Browse Cameras, 1 item"]')`),true,`Keyboard Right moves focus to the next category at ${width}px`);
        assert(geometry.video&&!geometry.video.paused&&geometry.video.time>.2&&geometry.video.src.endsWith("/gear-loop-mobile.mp4"),`Mobile gear video plays inline at ${width}px`);
      } else if(width===768){
        assert.equal(geometry.filtersDisplay,"flex",`Tablet secondary filters retain their existing visible layout`);
        assert(geometry.railScroll.scrollWidth<=geometry.railScroll.clientWidth+1,`The tablet category row preserves its current wrap/fit behavior`);
      } else {
        assert.equal(geometry.filtersDisplay,"flex",`Desktop secondary filters preserve their existing inline layout`);
        assert(geometry.railScroll.scrollWidth<=geometry.railScroll.clientWidth+1,`Desktop category tabs preserve their existing wrap/fit behavior`);
      }
      if(width>=640){const shot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`catalog-${width}x${height}-initial.png`),Buffer.from(shot.data,"base64"));}

      await browser.evaluate(`document.querySelector('.gear-card')?.scrollIntoView({block:'start'})`);
      const cardAudit=await browser.evaluate(`(()=>[...document.querySelectorAll('.gear-card')].map(card=>{const link=card.querySelector('a[data-listing-id]'),image=card.querySelector('img'),listing=window.__listings.find(item=>item._id===link?.dataset.listingId),box=card.getBoundingClientRect(),imageBox=image?.parentElement?.getBoundingClientRect(),title=card.querySelector('h3'),daily=card.querySelector('.font-display'),weekly=card.querySelector('.font-mono'),action=[...card.querySelectorAll('a[data-listing-id] span')].find(node=>/Choose dates|View details/.test(node.textContent)),rect=node=>node?.getBoundingClientRect(),overlap=(a,b)=>!!a&&!!b&&a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1;return{id:link?.dataset.listingId,left:box.left,right:box.right,width:box.width,top:box.top,imageAlt:image?.alt,imagePath:image?new URL(image.src,location.href).pathname:null,expectedImage:listing?.heroImage,expectedAlt:listing?.expectedTitle??listing?.title,displayTitle:title?.textContent?.trim(),imageWidth:imageBox?.width,imageHeight:imageBox?.height,imageRatio:imageBox?.width/imageBox?.height,titleFits:!title||title.scrollWidth<=title.clientWidth+1,priceActionOverlap:overlap(rect(daily),rect(action)),weeklyPriceOverlap:overlap(rect(daily),rect(weekly))}}))()`);
      const expectedColumns=width<640?2:width<768?3:width<1024?4:width<1280?5:6;
      const minCardWidth=width<640?width*.38:width<768?width*.25:width<1024?width*.2:width<1280?width*.16:width*.12;
      const firstRowCount=cardAudit.filter(card=>Math.abs(card.top-cardAudit[0].top)<1).length;
      assert(cardAudit.every(card=>card.left>=-1&&card.right<=width+1&&card.width>=minCardWidth),`Listing cards use the available grid width without clipping or oversized narrow columns at ${width}px: ${JSON.stringify(cardAudit.map(({left,right,width:cardWidth})=>({left,right,width:cardWidth})))}`);
      assert.equal(firstRowCount,expectedColumns,`Listing cards use ${expectedColumns} columns at ${width}px`);
      const cardControls=await browser.evaluate(`(()=>[...document.querySelectorAll('.gear-card')].map(card=>{const button=card.querySelector('button[aria-label]'),rect=button?.getBoundingClientRect();return{buttonWidth:rect?.width,buttonHeight:rect?.height,overflow:card.scrollWidth>card.clientWidth+1}}))()`);
      assert(cardControls.every(card=>card.buttonWidth>=44&&card.buttonHeight>=44&&!card.overflow),`Compact cards keep full-size favourite targets without horizontal overflow at ${width}px`);
      assert(cardAudit.every(card=>card.imagePath===card.expectedImage&&card.imageAlt===card.expectedAlt&&card.displayTitle===card.expectedAlt&&card.imageWidth>0&&card.imageHeight>0),`Each card shows its listing's real primary photo and descriptive alt text at ${width}px: ${JSON.stringify(cardAudit)}`);
      assert(cardAudit.every(card=>card.imageRatio>=1.30&&card.imageRatio<=1.37),`Listing photos use the uniform 4:3 dark-studio catalogue frame without changing their source at ${width}px: ${JSON.stringify(cardAudit.map(({id,imageRatio})=>({id,imageRatio})))}`);
      assert(cardAudit.every(card=>card.titleFits&&!card.priceActionOverlap&&!card.weeklyPriceOverlap),`Listing title, daily/weekly rates and action remain readable without clipping or collision at ${width}px: ${JSON.stringify(cardAudit.map(({id,titleFits,priceActionOverlap,weeklyPriceOverlap})=>({id,titleFits,priceActionOverlap,weeklyPriceOverlap})))}`);
      const imageLoaded=await browser.evaluate(`(()=>{const image=document.querySelector('.gear-card img');return !!image&&image.complete&&image.naturalWidth>0})()`);
      assert(imageLoaded,`A real listing photo loads in the rendered card at ${width}px`);
      const cardShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
      fs.writeFileSync(path.join(out,`catalog-${width}x${height}-cards.png`),Buffer.from(cardShot.data,"base64"));
      await browser.evaluate(`window.scrollTo(0,0)`);

      console.log(`PASS initial catalog ${width}px ${JSON.stringify({scrollWidth:geometry.scrollWidth,banner:geometry.banner,toolbar:geometry.toolbar,cardCount:geometry.cardCount,video:geometry.video})}`);
    }
    // Search/filter state interactions on a phone, with only a synthetic catalog in the isolated fixture.
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:320,height:844,deviceScaleFactor:1,mobile:true});
    const analyticsFixture = await browser.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`
      Object.defineProperty(navigator,'webdriver',{get:()=>false});
      Object.defineProperty(navigator,'userAgent',{get:()=> 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36'});
      localStorage.setItem('dbc_ga_consent','granted');
    `});
    const outcomes = `window.__analytics?.filter(event=>event.type.startsWith('search')&&event.type!=='search_tag').map(({type,path})=>({type,path}))`;
    for (const [query,type] of [["sony","search_with_results"],["unlisted-mount","search_without_results"]]) {
      await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear?q=${query}`);
      for (let attempt=0;attempt<80&&!await browser.evaluate(`(${outcomes})?.length`);attempt++) await wait(50);
      assert.deepEqual(await browser.evaluate(outcomes),[{type,path:query}],'The actual catalogue reports one completed search outcome');
    }
    await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear?q=sony`);
    for (let attempt=0;attempt<80&&!await browser.evaluate(`(${outcomes})?.length`);attempt++) await wait(50);
    await browser.evaluate(`(()=>{const input=document.querySelector('[aria-label="Maximum daily rental price in pounds"]');const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'25');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    for (let attempt=0;attempt<80&&!await browser.evaluate(`(${outcomes})?.some(event=>event.type==='search_filtered_without_results')`);attempt++) await wait(50);
    assert.deepEqual(await browser.evaluate(outcomes),[{type:'search_with_results',path:'sony'},{type:'search_filtered_without_results',path:'sony'}],'A filter that hides all matching gear is distinguished from missing inventory');
    await browser.cmd("Page.removeScriptToEvaluateOnNewDocument",{identifier:analyticsFixture.identifier});
    await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear?q=aputure`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('.gear-card h3')?.textContent.includes('GM Zoom Lens')`);attempt++)await wait(50);
    assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('.gear-card h3')].map(node=>node.textContent.trim())`),["Sony 24–70mm f/2.8 GM Zoom Lens"],"An imported search alias finds the listing without appearing as its name");
    await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear?q=sony`);
    for(let attempt=0;attempt<100&&!await browser.evaluate(`document.querySelectorAll('.gear-card').length===3`);attempt++)await wait(50);
    const searchState=await browser.evaluate(`(()=>{const reset=document.querySelector('[aria-label="Reset gear search and filters"]');return{value:document.querySelector('input[placeholder="Search gear…"]')?.value,count:document.querySelectorAll('.gear-card').length,reset:reset?.textContent.trim(),resetHeight:reset?.getBoundingClientRect().height,titles:[...document.querySelectorAll('.gear-card h3')].map(e=>e.textContent.trim())}})()`);
    assert.equal(searchState.value,"sony");assert.equal(searchState.count,3);assert(searchState.titles.every(title=>/Sony/i.test(title)));
    assert.equal(searchState.reset,"Reset","A search-only state has an explicit clear action");
    assert(searchState.resetHeight>=44,"Reset is a full-height phone touch target");
    const finalSearchRow=await browser.evaluate(`(()=>{const grid=document.querySelector('.gear-listing-grid'),cards=[...grid.querySelectorAll('.gear-card')],rows=new Map();for(const card of cards){const top=Math.round(card.getBoundingClientRect().top);rows.set(top,[...(rows.get(top)||[]),card.getBoundingClientRect()])}const last=[...rows.values()].at(-1),box=grid.getBoundingClientRect();return{count:cards.length,lastRowCount:last?.length,gridCenter:(box.left+box.right)/2,rowCenter:last?.reduce((sum,rect)=>sum+(rect.left+rect.right)/2,0)/(last?.length||1),lastCard:last?.map(rect=>({left:rect.left,right:rect.right,width:rect.width}))}})()`);
    assert.equal(finalSearchRow.count,3,"The Sony search leaves a real partial final row");
    assert.equal(finalSearchRow.lastRowCount,1,"The third matching item forms the partial final row on a phone");
    assert(Math.abs(finalSearchRow.rowCenter-finalSearchRow.gridCenter)<=1,`A partial final row is centered instead of stranded on the left: ${JSON.stringify(finalSearchRow)}`);
    const shot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,"catalog-320-search.png"),Buffer.from(shot.data,"base64"));
    console.log(`AUDIT search-only state ${JSON.stringify(searchState)}`);
    await browser.evaluate(`document.querySelector('[aria-label="Reset gear search and filters"]')?.click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelectorAll('.gear-card').length===6&&document.querySelector('input[placeholder="Search gear…"]')?.value===''`);attempt++)await wait(50);
    assert.equal(await browser.evaluate(`location.pathname+location.search`),"/gear","Reset also removes stale search parameters from the URL");
    assert.equal(await browser.evaluate(`document.querySelectorAll('.gear-card').length`),6,"Reset restores the full catalogue");
    await browser.evaluate(`document.querySelector('[aria-label="Browse Lenses, 2 items"]').click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelectorAll('.gear-card').length===2`);attempt++)await wait(50);
    assert.equal(await browser.evaluate(`document.querySelector('[role="status"]').textContent.trim()`),"2 items in this category","Category-only status describes the active category accurately");
    assert(await browser.evaluate(`!!document.querySelector('[aria-label="Reset gear search and filters"]')`),"Category-only selection also exposes Reset");
    await browser.evaluate(`document.querySelector('[aria-label="Reset gear search and filters"]').click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelectorAll('.gear-card').length===6`);attempt++)await wait(50);
    await browser.evaluate(`document.querySelector('button[aria-label="Open menu"]').click()`);
    assert.equal(await browser.evaluate(`document.querySelector('button[aria-label="Open menu"]').getAttribute('aria-expanded')`),"true","Header menu opens from a phone-width tap");
    assert.equal(await browser.evaluate(`document.querySelector('nav[aria-label="Mobile menu"] a[href="/how-it-works"]')?.textContent`),"How it works","The mobile menu exposes its page navigation");
    await browser.evaluate(`document.querySelector('button[aria-label="Open menu"]').click()`);
    await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear?q=sony`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelectorAll('.gear-card').length===3`);attempt++)await wait(50);
    await browser.evaluate(`document.querySelector('[aria-label="Browse Lenses, 2 items"]')?.click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelectorAll('.gear-card').length===1&&document.querySelector('.gear-card h3')?.textContent?.includes('lens')`);attempt++)await wait(50);
    assert.equal(await browser.evaluate(`document.querySelectorAll('.gear-card').length`),1,"Lens category combines with search and returns the matching lens listing");
    const assemblyPool = await browser.evaluate(`(() => {
      const showcase = document.querySelector('[data-testid="assembly-showcase"]');
      const ids = showcase.dataset.ids.split(',');
      return { loading: showcase.dataset.loading, types: window.__listings.filter(item => ids.includes(item._id)).map(item => item.itemType) };
    })()`);
    assert.equal(assemblyPool.loading, 'false');
    assert(assemblyPool.types.includes('camera-body') && assemblyPool.types.includes('lens'), 'The assembly preview keeps cross-department gear when the grid is filtered to lenses');
    assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Browse Lenses, 2 items"]').getAttribute('aria-pressed')`),"true","Selected mobile category exposes its pressed state");
    await browser.evaluate(`document.querySelector('button[aria-controls="gear-refinements"]').click()`);
    assert.equal(await browser.evaluate(`document.querySelector('button[aria-controls="gear-refinements"]').getAttribute('aria-expanded')`),"true","The mobile filter disclosure opens on tap");
    assert.notEqual(await browser.evaluate(`getComputedStyle(document.querySelector('#gear-refinements')).display`),"none","Filter controls become visible after opening");
    await browser.evaluate(`(()=>{const e=document.querySelector('[aria-label="Filter gear by brand"]');e.value='Sony';e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('.gear-card h3')?.textContent?.includes('Sony')`);attempt++)await wait(50);
    const final=await browser.evaluate(`(()=>({count:document.querySelectorAll('.gear-card').length,hrefs:[...document.querySelectorAll('.gear-card')].map(e=>e.querySelector('a[href]')?.getAttribute('href')??null),text:document.querySelector('[role="status"]')?.textContent.trim(),tabWidth:document.querySelector('[aria-label="Gear categories"]')?.getBoundingClientRect().width,resetVisible:[...document.querySelectorAll('button')].some(b=>/Clear filters|Reset/.test(b.textContent)&&getComputedStyle(b).display!=='none')}))()`);

    assert.equal(final.count,1,"Brand and category filters combine without stale results");
    assert.equal(final.text,"1 item matches these filters","A single filtered result uses correct status text");
    assert.equal(final.hrefs[0],"/gear/sony-24-70-lens","A real GearCard keeps its product detail destination");
    console.log(`PASS category, search, mobile disclosure, brand filter and product navigation ${JSON.stringify(final)}`);
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await browser.evaluate(`document.querySelector('.gear-card')?.scrollIntoView({block:'center'})`);
    const singleCard=await browser.evaluate(`(()=>{const card=document.querySelector('.gear-card'),box=card?.getBoundingClientRect(),image=card?.querySelector('img')?.getBoundingClientRect();return{cardWidth:box?.width,imageWidth:image?.width,viewport:innerWidth}})()`);
    assert(singleCard.cardWidth>=320&&singleCard.cardWidth<=384,`A single desktop result uses its intended readable card width without stretching across the catalogue: ${JSON.stringify(singleCard)}`);
    const singleCardShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
    fs.writeFileSync(path.join(out,"catalog-1440-single-result.png"),Buffer.from(singleCardShot.data,"base64"));
    await browser.evaluate(`(() => {
      const input = document.querySelector('input[placeholder="Search gear…"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
      input.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('[aria-label="Browse Lighting, 1 item"]').click();
    })()`);
    const lightingBrand = await browser.evaluate(`(() => {
      const brand = document.querySelector('[aria-label="Filter gear by brand"]');
      return { brand: brand.value, cards: document.querySelectorAll('.gear-card').length };
    })()`);
    assert.deepEqual(lightingBrand,{brand:"Sony",cards:0},"The selected brand remains visible when the new category contains no matching gear");
    for (const width of [320, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
      const brandFilter = `document.querySelector('[aria-label="Filter gear by brand"]')`;
      await browser.evaluate(`${brandFilter}.scrollIntoView({block:'center',behavior:'instant'})`);
      await browser.evaluate(`document.querySelector('[aria-label="Browse Lighting, 1 item"]').scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})`);
      const filters = await browser.evaluate(`[...document.querySelectorAll('#gear-refinements select')].map(select=>{
        const style = getComputedStyle(select);
        const rect = select.getBoundingClientRect();
        return {height:rect.height,right:rect.right,availableTextHeight:select.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom),fontSize:parseFloat(style.fontSize)};
      })`);
      assert(filters.every(select=>select.height>=44&&select.right<=width&&select.availableTextHeight>=select.fontSize+4),`Filter values fit in their controls at ${width}px: ${JSON.stringify(filters)}`);
      const screenshot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
      fs.writeFileSync(path.join(out,`catalog-${width}-selected-brand-empty-category.png`),Buffer.from(screenshot.data,"base64"));
    }
    await browser.evaluate(`(() => {
      const brand = document.querySelector('[aria-label="Filter gear by brand"]');
      brand.value = 'all';
      brand.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('.gear-card h3')?.textContent?.includes('Nanlite')`);attempt++)await wait(50);
    assert(await browser.evaluate(`document.querySelector('.gear-card h3')?.textContent?.includes('Nanlite')`),"Clearing only the brand reveals gear in the selected Lighting category");
    await browser.evaluate(`document.querySelector('[aria-label="Reset gear search and filters"]')?.click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelectorAll('.gear-card').length===6`);attempt++)await wait(50);
    await browser.evaluate(`(()=>{const schedule=window.setTimeout.bind(window);window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?150:delay,...args);window.__gearReadFailure='stalled'})()`);
    await browser.evaluate(`(()=>{window.__listings.push(${JSON.stringify({ _id:"red-marketing-camera",slug:"red-komodo",title:"RED Komodo Cinema Camera",category:"Cameras",itemType:"camera-body",active:true,marketingOnly:true,displayOnly:false,bookable:false,heroImage:"/images/home/maintained-cinema-gear-20261028.webp",imageSources:["/images/home/maintained-cinema-gear-20261028.webp"],pricing:{daily:100},depositAmount:50,minimumRentalDays:1 })},${JSON.stringify({ _id:"red-hidden-camera",slug:"red-hidden",title:"RED Hidden Cinema Camera",category:"Cameras",active:true,suppressed:true,bookable:false,heroImage:"/images/home/maintained-cinema-gear-20261028.webp",pricing:{daily:100} })},${JSON.stringify({ _id:"red-inactive-camera",slug:"red-inactive",title:"RED Inactive Cinema Camera",category:"Cameras",active:false,bookable:false,heroImage:"/images/home/maintained-cinema-gear-20261028.webp",pricing:{daily:100} })});const input=document.querySelector('input[placeholder="Search gear…"]');const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'RED cameras');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    const retryGear = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry gear results')`;
    for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${retryGear})`);attempt++)await wait(50);
    assert(await browser.evaluate(`!!(${retryGear})&&!!document.querySelector('#gear-toolbar')&&!!document.querySelector('[aria-label="Reset gear search and filters"]')`),'A stalled search keeps the toolbar, filters and original search intact');
    assert(await browser.evaluate(`[...document.querySelectorAll('a[href="/contact"]')].some(link=>link.textContent==='Ask about your kit' && link.closest('[role="status"]'))`),
      'A stalled search offers support beside its retry');
    await browser.evaluate(`(${retryGear}).click()`);
    assert.equal(await browser.evaluate(`document.activeElement?.value`),'RED cameras','Retry preserves the search and moves focus to the field');
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelectorAll('.gear-card').length===1&&document.querySelector('.gear-card h3')?.textContent?.includes('RED Komodo')`);attempt++)await wait(50);
    const marketingSearch=await browser.evaluate(`(()=>{const card=document.querySelector('.gear-card'),link=card?.querySelector('a[data-listing-id]'),image=card?.querySelector('img'),call=[...window.__catalogCalls].reverse().find(item=>item.key==='catalog.listListingCards'&&item.args?.search==='red');return{count:document.querySelectorAll('.gear-card').length,title:card?.querySelector('h3')?.textContent.trim(),href:link?.getAttribute('href'),photo:image?.getAttribute('src'),photoAlt:image?.getAttribute('alt'),action:card?.textContent.includes('View alternatives'),detailAction:card?.textContent.includes('View details'),bookAction:card?.textContent.includes('Choose dates'),plusAction:!!card?.querySelector('[data-testid="gear-card-add"]'),unavailableLabel:card?.querySelector('[data-testid="unavailable-listing-badge"]')?.textContent.trim()??null,badgeLabels:[...card.querySelectorAll('.gaffer-pick-badge')].map(node=>node.textContent.trim()),displayOnlyBadge:[...card.querySelectorAll('span')].some(node=>node.textContent.trim()==='Display only'),requestToConfirmBadge:/\\brequest\\s+to\\s+confirm\\b/i.test(card?.textContent??''),query:call?.args}})()`);
    assert.equal(marketingSearch.query?.search,"red","Catalog search removes the Cameras category word before querying titles");
    assert.equal(marketingSearch.query?.category,"Cameras","The recognized camera department scopes the catalog query");
    assert.equal(marketingSearch.count,1,"Search reveals only the active marketing-only RED camera, not suppressed or inactive matches");
    assert.equal(marketingSearch.title,"RED Komodo Cinema Camera");
    assert.equal(marketingSearch.href,"/gear/red-komodo","The non-bookable marketing result opens its product details");
    assert.equal(marketingSearch.photo,"/images/home/maintained-cinema-gear-20261028.webp");
    assert.equal(marketingSearch.photoAlt,"RED Komodo Cinema Camera");
    assert(!marketingSearch.action&&!marketingSearch.detailAction&&!marketingSearch.bookAction&&marketingSearch.plusAction,"The visible non-bookable marketing listing keeps the clean + control instead of Choose dates; availability is checked later in the basket.");
    assert.equal(marketingSearch.unavailableLabel,null,"Unavailable status appears after the renter enters the booking flow, not on the catalogue card");
    assert.deepEqual(marketingSearch.badgeLabels,[],"The marketing listing has no Gaffer's pick or Suggested badge unless Gaffer actually assigned one");
    assert.equal(marketingSearch.displayOnlyBadge,false,"A marketing-only item is not mislabeled with the separate inventory display-only badge");
    assert.equal(marketingSearch.requestToConfirmBadge,false,"The public catalog card does not render a request-to-confirm badge");
    const marketingShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync("/tmp/dbc-gear-catalogue-red-cameras.png",Buffer.from(marketingShot.data,"base64"));
    console.log(`PASS catalog search RED cameras discovers the active request-only item and excludes hidden/inactive listings ${JSON.stringify(marketingSearch)}`);
    await browser.evaluate(`(()=>{window.__listings.push(${JSON.stringify({ _id:"display-only-demo",slug:"display-only-demo",title:"Display only reference body",category:"Cameras",itemType:"camera-body",active:true,displayOnly:true,bookable:false,heroImage:"/images/home/maintained-cinema-gear-20261028.webp",imageSources:["/images/home/maintained-cinema-gear-20261028.webp"],pricing:{daily:100},depositAmount:50,minimumRentalDays:1 })});const input=document.querySelector('input[placeholder="Search gear…"]'),setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Display only reference body');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('.gear-card h3')?.textContent?.includes('Display only reference body')`);attempt++)await wait(50);
    const displayOnlyCard=await browser.evaluate(`(()=>{const card=document.querySelector('.gear-card'),text=card?.innerText??'';return{count:document.querySelectorAll('.gear-card').length,chip:[...card.querySelectorAll('span')].some(node=>node.textContent.trim()==='Display only'),requestCopy:text.includes('Available by request'),interestButton:[...card.querySelectorAll('button')].find(button=>button.textContent.trim()==='Register interest')?.textContent.trim(),rentalAction:/Choose dates|View details/.test(text),dailyPrice:/£\d/.test(text)}})()`);
    assert.equal(displayOnlyCard.count,1);
    assert.equal(displayOnlyCard.chip,true,"display-only state remains visible on the card");
    assert.equal(displayOnlyCard.requestCopy,false,"the redundant request label is removed");
    assert.equal(displayOnlyCard.interestButton,"Register interest","register-interest action remains available");
    assert.equal(displayOnlyCard.rentalAction,false,"display-only equipment is never presented as rentable");
    assert.equal(displayOnlyCard.dailyPrice,false,"display-only pricing is not presented as an online rental quote");
    await browser.evaluate(`[...document.querySelectorAll('.gear-card button')].find(button=>button.textContent.trim()==='Register interest')?.click()`);
    assert.equal(await browser.evaluate(`[...document.querySelectorAll('.gear-card button')].some(button=>button.textContent.includes('Interest noted'))`),true,"register-interest continues to respond");
    console.log(`PASS display-only card keeps its state and working interest action without duplicate request copy ${JSON.stringify(displayOnlyCard)}`);
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear`);
    const openShortlist = ids => browser.evaluate(`(() => {window.__suggestedIds=${JSON.stringify(ids)};history.pushState({},'','/gear?cat=Lenses&q=retired%20lens&gaffer=1');dispatchEvent(new PopStateEvent('popstate'))})()`);
    const browseCategory = `[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Browse Lenses')`;
    await openShortlist(["retired-lens","lens-sony-2470"]);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('.gear-card h3')?.textContent?.includes('Sony 24')`);attempt++)await wait(25);
    assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('.gear-card h3')].map(node=>node.textContent.trim())`),["Sony 24–70mm f/2.8 GM Zoom Lens"],"A shortlist with one surviving pick keeps that listing rather than mixing in unpicked gear");
    await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear`);
    await openShortlist(["retired-lens"]);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${browseCategory})`);attempt++)await wait(25);
    assert(await browser.evaluate(`!!(${browseCategory})&&document.body.textContent.includes('Gaffer’s picks are no longer listed.')`),"An expired Gaffer shortlist gives renters a clear way to browse live alternatives");
    await browser.evaluate(`(${browseCategory}).scrollIntoView({block:'center'})`);
    const shortlistShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,"gaffer-shortlist-recovery-390.png"),Buffer.from(shortlistShot.data,"base64"));
    await browser.evaluate(`(${browseCategory}).click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelectorAll('.gear-card').length===2`);attempt++)await wait(25);
    assert.deepEqual(await browser.evaluate(`({category:new URLSearchParams(location.search).get('cat'),shortlist:new URLSearchParams(location.search).has('gaffer'),search:document.querySelector('input[placeholder="Search gear…"]').value,resultCount:document.querySelectorAll('.gear-card').length})`),{category:"Lenses",shortlist:false,search:"",resultCount:2},"Browsing alternatives drops the stale shortlist and search, preserving the original category");
    console.log("PASS stale Gaffer recommendations recover into live category inventory and surviving picks remain intact.");
    for (const width of [390,1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:width<768?3:1,mobile:width<768});
      await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear?block-video=1`);
      for(let attempt=0;attempt<100&&!await browser.evaluate(`(()=>{const video=document.querySelector('video');return video&&video.paused&&video.poster&&video.currentSrc})()`);attempt++)await wait(50);
      const fallback=await browser.evaluate(`(()=>{const video=document.querySelector('video');return{videoSrc:video?.currentSrc,paused:video?.paused,muted:video?.muted,poster:video?.poster,posterDisplayed:!!video?.poster&&!video?.currentTime,manualPlayUi:!!document.querySelector('[data-testid="gear-video-play"]')||[...document.querySelectorAll('button,a')].some(control=>/play\s+(the\s+)?(gear page\s+)?film/i.test(control.textContent+' '+(control.getAttribute('aria-label')||'')))}})()`);
      assert(fallback.videoSrc.endsWith(width<768?"/gear-loop-mobile.mp4":"/gear-loop.mp4"),`Blocked autoplay retains the viewport-appropriate gear video source at ${width}px: ${JSON.stringify(fallback)}`);
      assert(fallback.paused&&fallback.muted&&fallback.posterDisplayed,`Blocked autoplay leaves the muted video poster visible at ${width}px: ${JSON.stringify(fallback)}`);
      assert.equal(fallback.manualPlayUi,false,`Blocked autoplay does not show a manual “Play the film” control at ${width}px`);
      const shot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(`/tmp/dbc-gear-video-${width}-poster-fallback.png`,Buffer.from(shot.data,"base64"));
    }
    console.log("PASS muted autoplay runs at phone/tablet/desktop sizes; blocked autoplay retains the poster without a manual-play prompt.");
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear?race-video=1`);
    for(let attempt=0;attempt<100&&!await browser.evaluate(`!!window.__rejectOldGearPlay`);attempt++)await wait(25);
    assert(await browser.evaluate(`!!window.__rejectOldGearPlay`),'The old mobile play request is pending');
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:900,height:844,deviceScaleFactor:1,mobile:false});
    for(let attempt=0;attempt<100&&!await browser.evaluate(`(()=>{const video=document.querySelector('video');return video&&!video.paused&&video.readyState>=2&&video.currentTime>.1&&video.currentSrc.endsWith('/gear-loop.mp4')})()`);attempt++)await wait(50);
    assert(await browser.evaluate(`(()=>{const video=document.querySelector('video');return video&&!video.paused&&video.readyState>=2&&video.currentTime>.1&&video.currentSrc.endsWith('/gear-loop.mp4')})()`),'The new desktop source is playing before the older request rejects');
    await browser.evaluate(`window.__rejectOldGearPlay(Object.assign(new Error('old source aborted'),{name:'AbortError'}))`);await wait(100);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="gear-video-play"]')`),false,'A late error from the old source never adds a manual-play prompt');
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:3,mobile:true});
    await browser.cmd("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear`);
    for(let attempt=0;attempt<100&&!await browser.evaluate(`(()=>{const video=document.querySelector('video');return !!video&&video.paused&&video.poster})()`);attempt++)await wait(50);
    const reducedMotion=await browser.evaluate(`(()=>{const video=document.querySelector('video');return{paused:video?.paused,muted:video?.muted,poster:video?.poster,source:video?.currentSrc,manualPlayUi:!!document.querySelector('[data-testid="gear-video-play"]')||[...document.querySelectorAll('button,a')].some(control=>/play\s+(the\s+)?(gear page\s+)?film/i.test(control.textContent+' '+(control.getAttribute('aria-label')||'')))}})()`);
    assert(reducedMotion.paused&&reducedMotion.muted&&reducedMotion.poster&&!reducedMotion.manualPlayUi,`Reduced motion keeps the poster and shows no manual-play prompt on mobile: ${JSON.stringify(reducedMotion)}`);
    const reducedShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(`/tmp/dbc-gear-video-390-reduced-motion.png`,Buffer.from(reducedShot.data,"base64"));
    await browser.cmd("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"no-preference"}]});
    for(let attempt=0;attempt<100&&!await browser.evaluate(`(()=>{const video=document.querySelector('video');return video&&!video.paused&&video.currentTime>.1})()`);attempt++)await wait(25);
    assert(await browser.evaluate(`(()=>{const video=document.querySelector('video');return video&&!video.paused&&video.muted&&video.loop&&video.currentSrc.endsWith('/gear-loop-mobile.mp4')&&!document.querySelector('[data-testid="gear-video-play"]')})()`),"Disabling reduced motion resumes the muted mobile video automatically with no prompt");
    await browser.cmd("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    for(let attempt=0;attempt<40&&!await browser.evaluate(`document.querySelector('video')?.paused`);attempt++)await wait(25);
    assert(await browser.evaluate(`(()=>{const video=document.querySelector('video');return video?.paused&&video.muted&&!!video.poster&&!document.querySelector('[data-testid="gear-video-play"]')})()`),"Enabling reduced motion pauses the mobile video and retains its poster with no manual-play prompt");
    console.log("PASS reduced motion pauses the muted mobile video to its poster without exposing a play button.");
    await browser.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await browser.cmd("Network.enable");
    await browser.cmd("Network.setCacheDisabled", { cacheDisabled: true });
    serveUndecodableMp4 = true;
    await navigateToFreshDocument(`http://127.0.0.1:${server.address().port}/gear?fallback-video=1`);
    for (const width of [390, 1440, 390]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
      const expectedPath = width < 768 ? "/gear-loop-mobile.webm" : "/gear-loop.webm";
      const playingFallback = `(() => {
        const video = document.querySelector('video');
        return video && video.currentSrc.endsWith(${JSON.stringify(expectedPath)}) && video.currentTime > .2
          && !video.paused && video.muted && video.playsInline && video.loop;
      })()`;
      for (let attempt = 0; attempt < 120 && !await browser.evaluate(playingFallback); attempt++) await wait(50);
      assert(await browser.evaluate(playingFallback), `An undecodable MP4 switches to the playing inline ${expectedPath} rendition at ${width}px`);
      assert(undecodableMp4Requests.has(expectedPath.replace(/\.webm$/, ".mp4")), `The agreed viewport first received undecodable MP4 bytes at ${width}px`);
      assert(mediaRanges.has(expectedPath), `${expectedPath} is served in a real Range/206 response`);
      assert(await browser.evaluate(`!document.querySelector('[data-testid="gear-video-play"]') && ![...document.querySelectorAll('button,a')].some(control => /play\\s+(the\\s+)?(gear page\\s+)?film/i.test(control.textContent + ' ' + (control.getAttribute('aria-label') || '')))`), `Codec fallback needs no manual play control at ${width}px`);
    }
    console.log("PASS undecodable MP4 responses automatically fall back to real mobile and desktop WebM byte ranges, including resizing back to mobile.");
    console.log(`Screenshots: ${out}`);
  } finally {
    if(browser){browser.close();await fetch(`${process.env.DBC_CDP_URL}/json/close/${browser.tabId}`).catch(()=>{})}
    if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once("exit",resolve));chrome.kill();await done}
    await new Promise(resolve=>server.close(resolve));await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
}
main().catch(error=>{console.error(error.stack??error);process.exitCode=1});
