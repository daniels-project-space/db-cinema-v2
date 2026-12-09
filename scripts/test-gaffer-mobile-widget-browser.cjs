const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");
const root = path.resolve(__dirname, "..");
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-gaffer-mobile-widget-"));
  const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {BotBubble} from './src/components/BotBubble';import styles from './src/components/HomeGearSearch.module.css';window.fixtureLiveRecommendations={ready:true,groups:{'0':{ready:true,preferred:{listingId:'sony-fx3',slug:'sony-fx3',title:'Sony FX3 camera',available:true,automaticEligible:true,requestCompatible:true},options:[]}},basket:[]};function SearchFixture(){return <><div className='fixture-spacer' aria-hidden='true'/><section className={styles.root}><div className='flex flex-wrap items-center justify-between gap-4'><div><p className='hud-label text-accent-300'>Your next shoot starts here</p><h2 className='mt-2 font-display text-2xl font-semibold text-white'>Find it. Pick your time. Make it yours.</h2></div><div className={styles.searchField}><form className={styles.inputShell} role='search'><svg className='h-5 w-5 shrink-0 text-accent-300' viewBox='0 0 24 24' aria-hidden='true'><circle cx='10' cy='10' r='6'/><path d='m15 15 5 5'/></svg><input className='min-w-0 flex-1 bg-transparent text-sm text-white' placeholder='Search gear or categories'/><a aria-label='Have AI assemble your kit' className='group/ai inline-flex items-center gap-1.5 rounded-full border border-accent-300/30 bg-accent-500/15 px-2.5 py-2 text-[10px] text-accent-200'><svg className='h-3.5 w-3.5 shrink-0' viewBox='0 0 20 20' aria-hidden='true'><path d='m10 1.8 1.45 5.1 5.1 1.45-5.1 1.45L10 14.9l-1.45-5.1-5.1-1.45 5.1-1.45L10 1.8Z'/></svg><span>AI kit</span></a></form></div></div></section></>}createRoot(document.getElementById('root')).render(<><SearchFixture/><BotBubble/></>);`;
  await esbuild.build({
    stdin: { contents: entry.replace("<section className={styles.root}>", "<section id='home-gear-search' className={styles.root}>"), resolveDir: root, loader: "tsx" },
    outfile: path.join(directory, "fixture.js"),
    bundle: true,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    plugins: [{ name: "isolated-gaffer-widget", setup(build) {
      build.onResolve({ filter: /^@\/components\/chat\/ChatKit$/ }, () => ({ path: path.join(root, "src/components/chat/ChatKit.tsx") }));
      build.onResolve({ filter: /^@\/components\/rentals\/HumanHandoffOffer$/ }, () => ({ path: path.join(root, "src/components/rentals/HumanHandoffOffer.tsx") }));
      build.onResolve({ filter: /^@\/lib\/chatLinks$/ }, () => ({ path: path.join(root, "src/lib/chatLinks.ts") }));
      build.onResolve({ filter: /^@\/lib\/chatNotificationOffer$/ }, () => ({ path: path.join(root, "src/lib/chatNotificationOffer.ts") }));
      build.onResolve({ filter: /^@\/lib\/gafferPendingMessage$/ }, () => ({ path: path.join(root, "src/lib/gafferPendingMessage.ts") }));
      build.onResolve({ filter: /^@\/lib\/liveRecommendations$/ }, () => ({ path: path.join(root, "src/lib/liveRecommendations.ts") }));
      build.onResolve({ filter: /^next\/link$|^next\/navigation$|^convex\/react$|^@cvx\/_generated\/api$|^@\/(components|lib)\// }, args => ({ path: args.path, namespace: "fixture" }));
      build.onResolve({ filter: /HomeGearSearch\.module\.css$/ }, () => ({ path: "home-search-css", namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
        const common = "import React from 'react';";
        let contents = "";
        switch (args.path) {
          case "home-search-css": contents = `export default {root:'root',searchField:'searchField',inputShell:'inputShell'}`; break;
          case "next/link": contents = `${common}export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`; break;
          case "next/navigation": contents = `export const usePathname=()=>location.pathname==='/checkout'?'/checkout':'/gear'`; break;
          case "convex/react": contents = `import React from 'react';export function useQuery(ref,args){const [,refresh]=React.useState(0);React.useEffect(()=>{const cb=()=>refresh(x=>x+1);window.addEventListener('fixture-thread',cb);return()=>window.removeEventListener('fixture-thread',cb)},[]);return ref==='gafferSelection.read'?{revision:0,lines:[]}:window.fixtureLoading?undefined:window.fixtureAccount?(window.fixtureThreads?.[args?.bookingId??'support']??[]):null}export function useAction(){return async()=>null}export function useMutation(ref){return async args=>{window.fixtureMutation={ref,args};if(window.fixtureWait)await window.fixtureWait;if(ref==='chat.send'||ref==='chat.recordGafferUserMessage'){const key=args.bookingId??'support';if(window.fixtureEarlyThread)return {messageId:'early-question',handledByHuman:false};window.fixtureThreads[key]=[...(window.fixtureThreads[key]??[]),{_id:'question-'+key,sender:'renter',text:args.text},{_id:'answer-'+key,sender:'bot',text:'Here is the extension estimate.',gafferAnsweredRenterId:'question-'+key,meta:{extensionOffer:{quoteStatus:'available',items:[],availableIndexes:[]}}}];window.dispatchEvent(new Event('fixture-thread'));return {messageId:'question-'+key,handledByHuman:false}}return null}}`; break;
          case "@cvx/_generated/api": contents = `const refs=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});export const api=refs`; break;
          case "@/components/useLiveRecommendations": contents = `export const useLiveRecommendations=()=>window.fixtureLiveRecommendations??null`; break;
          case "@/components/SmartImage": contents = `${common}export function SmartImage({src,alt=''}){return <img src={src} alt={alt}/>} `; break;
          case "@/lib/clientRequestId": contents = `export const createClientRequestId=()=> 'fixture-request-id'`; break;
          case "@/lib/site": contents = `export const CONTACT_EMAIL='info@dbcinemarentals.com'`; break;
          case "@/components/EmailLink": contents = `${common}export function EmailLink({label,className,ariaLabel,subject}){return <a href={'mailto:info@dbcinemarentals.com'+(subject?'?subject='+encodeURIComponent(subject):'')} aria-label={ariaLabel} className={className}>{label}</a>}`; break;
          case "@/components/icons": contents = `${common}const Icon=()=>null;const IconSend=props=><svg {...props} viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.5'><path d='M4.5 11.5L20 4l-4.5 16-4-7zM11.5 13L20 4'/></svg>;const IconX=()=> <span aria-hidden='true'>×</span>;export const IconSliders=Icon,IconTrash=Icon,IconCheck=Icon,IconArrowRight=Icon;export {IconX,IconSend}`; break;
          case "@/components/account/AccountProvider": contents = `import React from 'react';export function useAccount(){const [,refresh]=React.useState(0);React.useEffect(()=>{const cb=()=>refresh(x=>x+1);window.addEventListener('fixture-account',cb);return()=>window.removeEventListener('fixture-account',cb)},[]);return window.fixtureAccount??({token:null,me:null})}`; break;
          case "@/components/cart/CartProvider": contents = `export const useCart=()=>({items:[],add(item){window.fixtureAddedItem=item},async addAsync(item){window.fixtureAddedItem=item;return true},remove(){},async switchItemAsync(){}})`; break;
          case "@/components/chat/BotAvatar": contents = `${common}export function BotAvatar(){return <span aria-hidden='true'>G</span>}export function BotAvatarBadge(){return <span aria-hidden='true'>G</span>}`; break;
          case "@/components/GlowSlider": contents = `${common}export const GlowSlider=()=>null`; break;
          case "@/components/GafferCall": contents = `${common}export const GafferCall=()=>null`; break;
          case "@/components/gaffer/GafferSession": contents = `export const useGafferSession=()=>({state:location.search.includes('fixture-call')?'live':'idle',speaking:false,secs:0,dockOpen:false,setDockOpen(value){window.fixtureDockOpen=value}})`; break;
          case "@/components/rentals/HumanHandoffOffer": contents = `${common}export const HumanHandoffOffer=()=>null`; break;
          case "@/components/rentals/GafferExtensionOfferCard": contents = `${common}export const GafferExtensionOfferCard=()=> <div data-testid='extension-offer'>Extension estimate</div>`; break;
          default: throw Error(`Unexpected fixture import ${args.path}`);
        }
        return { loader: "tsx", resolveDir: root, contents };
      });
    } }],
  });

  const css = (await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css + "\n" + fs.readFileSync(path.join(root, "src/components/HomeGearSearch.module.css"), "utf8");
  const server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") { response.setHeader("content-type", "application/javascript"); return response.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
    if (request.url === "/fixture.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
    response.setHeader("content-type", "text/html"); response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#111;color:white}.fixture-spacer{height:calc(56px + 72svh)}</style><div id="root"></div>'+(request.url==='/auth'?'<script>window.fixtureAccount={token:"fixture-token",me:{_id:"fixture-account"}};window.fixtureThreads={support:[{_id:"support-1",sender:"bot",text:"Support conversation"}],rentalA:[{_id:"rental-1",sender:"bot",text:"Rental conversation"}]}</script>':'')+'<script src="/fixture.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let client, browser;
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
    for (const device of process.env.DBC_WIDGET_RENTAL_ONLY === "1" ? [] : [{ name: "phone-320x640", width: 320, height: 640, mobile: true }, { name: "phone-320x667", width: 320, height: 667, mobile: true }, { name: "phone-320", width: 320, height: 844, mobile: true }, { name: "phone-390x844", width: 390, height: 844, mobile: true }, { name: "phone-430x932", width: 430, height: 932, mobile: true }, { name: "tablet-768x900", width: 768, height: 900, mobile: false }, { name: "desktop-1440x900", width: 1440, height: 900, mobile: false }]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { ...device, deviceScaleFactor: 1 });
      await client.cmd("Page.navigate", { url: origin });
      await client.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: device.width === 320 ? "reduce" : "no-preference" }] });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[aria-label="Contact us — chat with Gaffer"]')`); attempt++) await wait(50);
      await wait(300);
      const launcher = await client.evaluate(`(()=>{const e=document.querySelector('[aria-label="Contact us — chat with Gaffer"]'),r=e?.getBoundingClientRect();return{exists:!!e,display:e&&getComputedStyle(e).display,width:r?.width,height:r?.height,right:innerWidth-r?.right,bottom:innerHeight-r?.bottom}})()`);
      assert(launcher.exists && launcher.display !== "none", `Gaffer launcher is available at ${device.width}px: ${JSON.stringify(launcher)}`);
      if (device.mobile) assert(launcher.width >= 44 && launcher.height >= 44 && launcher.right >= 10, `Mobile launcher remains a clear, reachable touch target at ${device.width}px: ${JSON.stringify(launcher)}`);
      const collision = await client.evaluate(`(()=>{const field=document.querySelector('.searchField')?.getBoundingClientRect(),chip=document.querySelector('[aria-label="Have AI assemble your kit"]')?.getBoundingClientRect(),input=document.querySelector('.inputShell input')?.getBoundingClientRect(),launcher=document.querySelector('[aria-label="Contact us — chat with Gaffer"]')?.getBoundingClientRect();const overlaps=(a,b)=>!!a&&!!b&&a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;return{fieldRight:field?.right,chipRight:chip?.right,inputWidth:input?.width,launcherLeft:launcher?.left,fieldOverlap:overlaps(field,launcher),chipOverlap:overlaps(chip,launcher)}})()`);
      assert.equal(collision.fieldOverlap, false, `The home search control clears the floating launcher at ${device.width}px: ${JSON.stringify(collision)}`);
      assert.equal(collision.chipOverlap, false, `“Find your kit” remains fully tappable beside the floating launcher at ${device.width}px: ${JSON.stringify(collision)}`);
      if(device.width<640 && process.env.DBC_GAFFER_WIDGET_ONLY!=='1') assert(collision.inputWidth>=100, `The phone search field keeps enough room for a readable hint at ${device.width}px: ${JSON.stringify(collision)}`);
      fs.writeFileSync(`/tmp/dbc-home-search-launcher-${device.name}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false })).data, "base64"));
      assert(await client.evaluate(`document.querySelector('[aria-label="Contact us — chat with Gaffer"]')?.textContent?.includes('G')`), `Closed Gaffer launcher shows its avatar at ${device.width}px`);
      await client.evaluate(`document.querySelector('[aria-label="Contact us — chat with Gaffer"]').click()`);
      await wait(750);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Contact us — chat with Gaffer"]')`), false, `The floating launcher disappears while Gaffer is open at ${device.width}px`);
      assert(await client.evaluate(`!!document.querySelector('.chat-panel [aria-label="Close chat"]')`), `The open panel keeps one visible close control at ${device.width}px`);
      if (device.mobile) assert(await client.evaluate(`!!document.querySelector('button[aria-label="Close Gaffer chat"]')`), `The phone panel dims the page behind it at ${device.width}px`);
       if (device.mobile) {
         const panel = await client.evaluate(`(()=>{const r=document.querySelector('.chat-panel')?.getBoundingClientRect();return{top:r?.top,bottom:r?.bottom,height:r?.height,viewport:innerHeight}})()`);
         assert(panel.height <= panel.viewport * 0.90 + 1 && panel.top >= 0 && panel.bottom <= panel.viewport, `The Gaffer panel stays compact and inside the phone viewport at ${device.width}px: ${JSON.stringify(panel)}`);
         assert(panel.height >= panel.viewport * 0.80, `The Gaffer panel preserves enough room for messages and the composer at ${device.width}px: ${JSON.stringify(panel)}`);
       }
      const greeting = await client.evaluate(`document.querySelector('.chat-panel .msg-left .whitespace-pre-wrap')?.textContent?.trim() ?? ''`);
      assert.match(greeting, /^Hi! I'm Gaffer\./, `The initial Gaffer greeting renders the assistant name as text at ${device.width}px`);
      assert(!greeting.includes("**"), `The initial Gaffer greeting contains no unrendered Markdown at ${device.width}px`);
      const quickReplies = await client.evaluate(`(()=>[...document.querySelectorAll('.chat-panel button')].filter(b=>b.classList.contains('chip-in')).map(b=>{const r=b.getBoundingClientRect();return{text:b.textContent.trim(),width:r.width,height:r.height}}))()`);
      assert(quickReplies.length > 0, `The real Gaffer quick replies render at ${device.width}px`);
      if (device.mobile) console.log(`QUICK REPLIES ${device.width}px ${JSON.stringify(quickReplies)}`);
      if (device.mobile) assert(quickReplies.every(chip => chip.height >= 44), `Gaffer quick replies meet the 44px phone touch target at ${device.width}px: ${JSON.stringify(quickReplies)}`);
      if (device.mobile) {
        const rail = await client.evaluate("(()=>{const e=document.querySelector('.chat-panel [aria-label^=\"Suggested replies\"]'),s=e&&getComputedStyle(e),r=e?.getBoundingClientRect();return{exists:!!e,scrollWidth:e?.scrollWidth,clientWidth:e?.clientWidth,overflowX:s?.overflowX,flexWrap:s?.flexWrap,left:r?.left,right:r?.right}})()");
        assert(rail.exists&&rail.flexWrap==="nowrap"&&rail.overflowX==="auto"&&rail.scrollWidth>rail.clientWidth, "Gaffer suggestions use one compact, horizontally scrollable phone rail at "+device.width+"px: "+JSON.stringify(rail));
        const rows=await client.evaluate("(()=>{const e=document.querySelector('.chat-panel [aria-label^=\"Suggested replies\"]');return new Set([...e.querySelectorAll('button.chip-in')].map(b=>Math.round(b.getBoundingClientRect().top))).size})()");
        assert.equal(rows,1,"All Gaffer suggestions share one row and leave vertical room for the conversation at "+device.width+"px");
        const visualPass=process.env.DBC_VISUAL_PASS||"baseline";
        fs.writeFileSync("/tmp/dbc-gaffer-chips-pass"+visualPass+"-"+device.name+"-start.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        const lastReply=await client.evaluate("(()=>{const rail=document.querySelector('.chat-panel [aria-label^=\"Suggested replies\"]'),items=[...rail.querySelectorAll('button.chip-in')];rail.scrollLeft=rail.scrollWidth;const r=items.at(-1).getBoundingClientRect(),box=rail.getBoundingClientRect();return{label:items.at(-1).textContent.trim(),left:r.left,right:r.right,railLeft:box.left,railRight:box.right,scrollLeft:rail.scrollLeft}})()");
        assert(lastReply.left>=rail.left-1&&lastReply.right<=rail.right+1&&lastReply.scrollLeft>0,"The final quick reply can be reached by horizontal touch scrolling at "+device.width+"px: "+JSON.stringify(lastReply));
        fs.writeFileSync("/tmp/dbc-gaffer-chips-pass"+visualPass+"-"+device.name+"-end.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      }
      else assert(quickReplies.every(chip => chip.height >= 36), `Gaffer quick replies remain comfortably tappable off-phone at ${device.width}px: ${JSON.stringify(quickReplies)}`);
      const disabledSend = await client.evaluate(`(()=>{const b=document.querySelector('.chat-panel button[aria-label="Send message"]'),s=b&&getComputedStyle(b),icon=b?.querySelector('svg'),path=icon?.querySelector('path');return{exists:!!b,disabled:b?.disabled,title:b?.title,color:s?.color,background:s?.backgroundColor,opacity:s?.opacity,iconStroke:path&&getComputedStyle(path).stroke}})()`);
      assert(disabledSend.exists && disabledSend.disabled, `The send control is correctly disabled before typing at ${device.width}px`);
      assert.equal(disabledSend.title, "Type a message to enable sending", `The disabled send control explains how to enable it at ${device.width}px`);
      assert.equal(disabledSend.opacity, "1", `The disabled send icon is not faded into invisibility at ${device.width}px`);
      assert.equal(disabledSend.iconStroke, disabledSend.color, `The send glyph remains visible in the disabled state at ${device.width}px`);
      assert.equal(disabledSend.background, "rgb(38, 35, 32)", `The disabled state uses a deliberate neutral surface at ${device.width}px`);
      assert.equal(disabledSend.color, "rgb(197, 171, 145)", `The disabled send glyph keeps readable contrast at ${device.width}px`);
      assert.equal(await client.evaluate(`document.querySelector('#gaffer-send-hint')?.textContent?.trim()`), "Type a message to enable sending.", `Screen readers receive the disabled-state explanation at ${device.width}px`);
      const composer = await client.evaluate(`(()=>{const e=document.querySelector('[aria-label="Message Gaffer"]'),s=getComputedStyle(e),c=document.createElement('canvas').getContext('2d');c.font=s.font;return{placeholder:e.placeholder,textWidth:c.measureText(e.placeholder).width,available:e.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)}})()`);
      assert(composer.textWidth <= composer.available, `The short composer hint fits without clipping at ${device.width}px: ${JSON.stringify(composer)}`);
      const panel = await client.evaluate(`(()=>{const e=document.querySelector('.chat-panel'),r=e?.getBoundingClientRect();return{exists:!!e,left:r?.left,right:r?.right,top:r?.top,bottom:r?.bottom,width:r?.width,height:r?.height,viewportWidth:innerWidth,viewportHeight:innerHeight}})()`);
      assert(panel.exists && panel.left >= 0 && panel.right <= panel.viewportWidth && panel.top >= 0 && panel.bottom <= panel.viewportHeight, `Gaffer panel stays inside the viewport at ${device.width}px: ${JSON.stringify(panel)}`);
      if (device.mobile) {
         assert(panel.left >= 10 && panel.width >= device.width - 28, `The phone chat uses the available width without touching screen edges at ${device.width}px: ${JSON.stringify(panel)}`);
      }
      const screenshot = Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64");
      fs.writeFileSync(`/tmp/dbc-gaffer-widget-${device.name}.png`, screenshot);
      if (device.mobile) fs.writeFileSync("/tmp/dbc-gaffer-widget-pass"+(process.env.DBC_VISUAL_PASS||"baseline")+"-"+device.name+".png", screenshot);
      await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Check camera availability');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      const enabledSend = await client.evaluate(`(()=>{const b=document.querySelector('.chat-panel button[aria-label="Send message"]');return{disabled:b?.disabled,title:b?.title,hint:document.querySelector('#gaffer-send-hint')?.textContent?.trim()}})()`);
      assert.equal(enabledSend.disabled, false, `Typing enables the send action at ${device.width}px`);
      assert.equal(enabledSend.title, "Send message", `The enabled send action has a clear tooltip at ${device.width}px`);
      assert.equal(enabledSend.hint, "Ready to send.", `The enabled send action has an updated screen-reader description at ${device.width}px`);
      await client.evaluate(`document.querySelector('.chat-panel [aria-label="Close chat"]')?.click()`);
      if (device.mobile) {
        await client.evaluate(`document.querySelector('[aria-label="Contact us — chat with Gaffer"]')?.click()`);
        await wait(250);
        await client.evaluate(`(()=>{document.body.dataset.mobileBookingDock='true';const dock=document.createElement('div');dock.id='test-booking-dock';dock.style.cssText='position:fixed;inset:auto 0 0;height:61px;z-index:30;background:#26221e;border-top:1px solid #d8ae7d';document.body.appendChild(dock)})()`);
        await wait(100);
        const dockLayout = await client.evaluate(`(()=>{const panel=document.querySelector('.chat-panel')?.getBoundingClientRect(),dock=document.querySelector('#test-booking-dock')?.getBoundingClientRect();return{panelTop:panel?.top,panelBottom:panel?.bottom,panelHeight:panel?.height,dockTop:dock?.top,gap:dock&&panel?dock.top-panel.bottom:null,viewportHeight:innerHeight}})()`);
        assert(dockLayout.panelTop > 0 && dockLayout.panelBottom <= dockLayout.dockTop && dockLayout.gap <= 24 && dockLayout.gap >= 0, `The real Gaffer popup anchors just above the mobile booking dock at ${device.width}px: ${JSON.stringify(dockLayout)}`);
        assert(dockLayout.panelHeight <= device.height * 0.52 + 1, `The docked Gaffer popup stays compact at ${device.width}px: ${JSON.stringify(dockLayout)}`);
        fs.writeFileSync(`/tmp/dbc-gaffer-product-dock-${device.name}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
        await client.evaluate(`document.querySelector('.chat-panel [aria-label="Close chat"]')?.click()`);
      }
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width:320, height:844, mobile:true, deviceScaleFactor:1 });
    await client.cmd("Page.navigate", { url: origin }); await wait(500);
    await client.evaluate(`document.body.style.paddingBottom='400px';(()=>{const nav=document.createElement('nav');nav.setAttribute('aria-label','Browse gear categories');nav.className='mt-4 grid grid-cols-2 gap-2';nav.innerHTML='<button class="min-h-10">Cameras</button><button class="min-h-10">Lenses</button>';document.querySelector('#home-gear-search form').after(nav);const e=nav.lastElementChild;window.scrollTo(0,e.getBoundingClientRect().top+scrollY-790)})()`);
    await wait(300);
    const categoryCollision = await client.evaluate(`(()=>{const a=document.querySelector('[aria-label="Browse gear categories"] button:last-child').getBoundingClientRect(),b=document.querySelector('[aria-label="Contact us — chat with Gaffer"]').getBoundingClientRect();return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top})()`);
    assert.equal(categoryCollision, false, 'the launcher clears category controls when the form has scrolled away');
    for (const height of [640, 844]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width:320, height, mobile:true, deviceScaleFactor:1 });
      for (const selector of ['#home-gear-search form', '[aria-label="Have AI assemble your kit"]', '[aria-label="Browse gear categories"] button:last-child']) {
        await client.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});window.scrollTo(0,e.getBoundingClientRect().top+scrollY-(innerHeight-55))})()`);
        await wait(150);
        const bounds = await client.evaluate(`(()=>{const a=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(),b=document.querySelector('[aria-label="Contact us — chat with Gaffer"]').getBoundingClientRect();return {top:a.top,bottom:a.bottom,height:innerHeight,intersects:a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top}})()`);
        assert(bounds.top < bounds.height && bounds.bottom > 0, `${selector} is in view at 320×${height}`);
        assert.equal(bounds.intersects, false, `${selector} stays clear of the launcher at 320×${height}: ${JSON.stringify(bounds)}`);
      }
    }
    await client.evaluate(`window.scrollTo(0,document.body.scrollHeight)`); await wait(200);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Contact us — chat with Gaffer"]').style.bottom`), '', 'the launcher returns to its normal position away from search');
    await client.cmd("Emulation.setDeviceMetricsOverride", { width:768, height:844, mobile:false, deviceScaleFactor:1 }); await wait(200);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Contact us — chat with Gaffer"]').style.bottom`), '', 'desktop resizing resets mobile avoidance');
    for (const call of [false, true]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width:320, height:640, mobile:true, deviceScaleFactor:1 });
      await client.cmd("Page.navigate", { url: `${origin}/checkout${call ? '?fixture-call' : ''}` });await wait(300);
      await client.evaluate(`(()=>{const main=document.createElement('main');main.style.cssText='position:fixed;bottom:8px;left:16px;right:16px';main.innerHTML='<input aria-label="Checkout detail" style="box-sizing:border-box;width:100%;height:48px"><button data-testid="checkout-step-continue-01" style="width:100%;height:48px">Continue</button>';document.body.append(main);window.checkoutClicks=0;main.querySelector('button').onclick=()=>window.checkoutClicks++})()`);await wait(200);
      const checkoutBounds = await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="checkout-step-continue-01"]').getBoundingClientRect(), launcher=document.querySelector('[data-on-call="true"], [aria-label="Contact us — chat with Gaffer"]'),b=launcher.getBoundingClientRect();return{overlap:a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top,launcherTop:b.top,display:getComputedStyle(launcher).display}})()`);
      assert.equal(checkoutBounds.overlap,false,`Checkout Continue clears the ${call?'live call':'chat'} launcher: ${JSON.stringify(checkoutBounds)}`);
      assert.equal(await client.evaluate(`(()=>{const a=document.querySelector('[aria-label="Checkout detail"]').getBoundingClientRect(),b=document.querySelector('[data-on-call="true"], [aria-label="Contact us — chat with Gaffer"]').getBoundingClientRect();return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top})()`),false,'Repositioning does not cover the preceding checkout input');
      await client.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
      assert.equal(await client.evaluate('window.checkoutClicks'),1,'Continue remains actionable');
      fs.writeFileSync(`/tmp/dbc-checkout-launcher-${call?'call':'chat'}-320.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      if(call){
        assert(checkoutBounds.display!=='none'&&checkoutBounds.launcherTop>=0,'The active call launcher remains visible');
        await client.evaluate(`document.querySelector('[data-on-call="true"]').click()`);
        assert.equal(await client.evaluate('window.fixtureDockOpen'),true,'Moving the live-call launcher preserves its call control');
      } else {
        assert.equal(checkoutBounds.display,'none','Idle mobile checkout has only the inline help trigger');
        await client.evaluate(`(()=>{const trigger=document.createElement('button');trigger.textContent='Chat with Gaffer';trigger.id='checkout-help-opener';trigger.onclick=()=>window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{returnFocus:trigger}}));document.querySelector('main').append(trigger);trigger.focus();trigger.click()})()`);
        for(let attempt=0;attempt<30&&!await client.evaluate(`!!document.activeElement?.closest('[aria-label="Chat with Gaffer"]')`);attempt++)await wait(30);
        assert(await client.evaluate(`!!document.activeElement?.closest('[aria-label="Chat with Gaffer"]')`),'The inline checkout help contract opens Gaffer and moves focus into the dialog');
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        for(let attempt=0;attempt<30&&!await client.evaluate(`document.activeElement?.id==='checkout-help-opener'`);attempt++)await wait(30);
        assert(await client.evaluate(`document.activeElement?.id==='checkout-help-opener' && !document.querySelector('[aria-label="Chat with Gaffer"]')`),'Escape closes Gaffer and returns focus to checkout help');
      }
    }
    await client.cmd("Page.navigate", { url: `${origin}/checkout?fixture-call` });await wait(250);
    await client.evaluate(`(()=>{const main=document.createElement('main');main.style.cssText='position:fixed;inset:0';main.innerHTML='<button style="width:100%;height:100%">Full screen checkout control</button>';document.body.append(main)})()`);await wait(200);
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-on-call="true"]')).position`),'relative','If no safe floating gap exists, the live-call launcher returns to document flow rather than covering checkout controls');
    await client.cmd("Emulation.setDeviceMetricsOverride", { width:390, height:844, mobile:true, deviceScaleFactor:1 });
    await client.cmd("Page.navigate", { url: origin });
    await wait(400);
    const listingImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='120'%3E%3Cdefs%3E%3ClinearGradient id='g' x2='0' y2='1'%3E%3Cstop stop-color='%236a5541'/%3E%3Cstop offset='1' stop-color='%23181818'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='160' height='120' fill='url(%23g)'/%3E%3Ccircle cx='122' cy='25' r='12' fill='%23f2c48f'/%3E%3Cpath d='M0 86L43 51l30 28 24-19 63 48H0' fill='%23352b24'/%3E%3C/svg%3E";
    await client.evaluate(`window.fetch=async()=>({ok:true,json:async()=>({reply:'Here is my answer.',cards:[{kind:'add',reason:'A camera for your shoot.',item:{listingId:'sony-fx3',slug:'sony-fx3',title:'Sony FX3 camera',image:null,imageSources:[${JSON.stringify(listingImage)}],start:'2030-01-01',end:'2030-01-01',days:1,perDay:48,total:48,available:true}}]})});document.querySelector('[aria-label="Contact us — chat with Gaffer"]').click()`);
    await wait(250);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Can I rent a camera?');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.chat-panel button[aria-label="Send message"]').click()})()`);
    for(let attempt=0;attempt<150&&!await client.evaluate(`!!document.querySelector('[aria-label="Save chat and set up alerts"]')`);attempt++)await wait(50);
    const guestOrder=await client.evaluate(`(()=>{const panel=document.querySelector('.chat-panel');return {text:panel.textContent,card:!!panel.querySelector('[aria-label="Save chat and set up alerts"]')}})()`);
    assert(guestOrder.card && guestOrder.text.indexOf('Here is my answer.') < guestOrder.text.indexOf('Stay in the loop'),'Guest onboarding follows the Gaffer answer');
    for (const width of [320,390]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:1});await wait(80);
      const invitation = await client.evaluate(`(()=>{const card=document.querySelector('[aria-label="Save chat and set up alerts"]'),bounds=card.getBoundingClientRect();return{pageWidth:document.documentElement.scrollWidth,cardLeft:bounds.left,cardRight:bounds.right,fit:card.scrollWidth<=card.clientWidth+1,actions:[...card.querySelectorAll('button')].map(button=>{const rect=button.getBoundingClientRect();return{height:rect.height,left:rect.left,right:rect.right}})}})()`);
      assert(invitation.pageWidth<=width&&invitation.fit&&invitation.actions.length===2&&invitation.actions.every(action=>action.height>=44&&action.left>=invitation.cardLeft-1&&action.right<=invitation.cardRight+1),`Guest alert actions fit and remain touch-sized at ${width}px: ${JSON.stringify(invitation)}`);
    }
    assert.equal(await client.evaluate(`document.querySelector('.chat-panel img[alt="Sony FX3 camera"]')?.getAttribute('src')`),listingImage,'A rental card uses its listing image when only imageSources is present');
    await client.evaluate(`([...document.querySelectorAll('.chat-panel button')].find(button=>button.textContent.trim()==='Add to basket'))?.click()`);
    assert.equal(await client.evaluate(`window.fixtureAddedItem?.heroImage`),listingImage,'Adding a gallery-only listing preserves its selected image in the cart');
    fs.writeFileSync('/tmp/dbc-guest-chat-notification-invitation.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`document.querySelector('[aria-label="Save chat and set up alerts"] button').click()`);
    await wait(300);
    const snapshot=await client.evaluate(`JSON.parse(localStorage.getItem('dbc_guest_chat_handoff_v1')||'null')`);
    assert.match(snapshot.transcript,/Can I rent a camera\?/);assert.match(snapshot.transcript,/Here is my answer/);
    await client.cmd("Page.navigate", { url: `${origin}/auth` });
    await wait(500);
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}))`);
    await client.evaluate(`window.fixtureThreads.rentalA=[{_id:'handoff-offer',sender:'bot',text:'Would you like me to connect you with the team?',meta:{offerHuman:true}},{_id:'pickup-reminder',sender:'system',text:'Your pickup is in one hour.',meta:{kind:'rental_chat_reminder',reminderKind:'pickup'}}];window.dispatchEvent(new Event('fixture-thread'))`);await wait(350);
    assert(await client.evaluate(`!!document.querySelector('[data-testid="human-handoff-offer"] button')`),'A reminder does not hide the offered team handoff');
    fs.writeFileSync('/tmp/dbc-gaffer-handoff-after-reminder.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="human-handoff-offer"] button').click()`);await wait(100);
    assert.deepEqual(await client.evaluate(`window.fixtureMutation`),{ref:'chat.requestHuman',args:{token:'fixture-token',offerMessageId:'handoff-offer',bookingId:'rentalA'}},'Handoff button sends the offered message and rental scope');
    await client.evaluate(`window.fixtureThreads.rentalA=[{_id:'rental-1',sender:'bot',text:'Rental conversation'}];window.dispatchEvent(new Event('fixture-thread'))`);await wait(100);
    await wait(400);
    assert.match(await client.evaluate(`document.querySelector('.chat-panel')?.textContent`), /Rental conversation/, "the selected rental thread is rendered in the widget");
    await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'persisted-catalogue',sender:'bot',text:'Here is a camera.',meta:{catalogueItems:[{title:'Sony FX3',slug:'sony-fx3',category:'Cameras',daily:48,heroImage:'/fixture-fx3.jpg',availability:'dates_required'},{title:'Unsafe',slug:'https://evil.invalid',category:'Cameras',availability:'available'}]}},{_id:'non-bot-catalogue',sender:'owner',text:'Team update',meta:{catalogueItems:[{title:'Not a Gaffer suggestion',slug:'fake-gear'}]}}];window.dispatchEvent(new Event('fixture-thread'))`);await wait(300);
    assert.equal(await client.evaluate(`document.querySelectorAll('.chat-panel [data-testid="gaffer-catalogue-card"]').length`),2,'Persisted authenticated catalogue suggestions render in the widget');
    assert.equal(await client.evaluate(`document.querySelector('.chat-panel [data-testid="gaffer-catalogue-card-link"]')?.getAttribute('href')`),'/gear/sony-fx3','The safe real listing link is preserved');
    assert.equal(await client.evaluate(`document.querySelectorAll('.chat-panel [data-testid="gaffer-catalogue-card-link"]').length`),1,'Unsafe listing paths never become clickable');
    assert.match(await client.evaluate(`document.querySelector('.chat-panel [aria-label="Gaffer gear suggestions"]')?.textContent??''`),/not reserved/i,'The widget does not promise a reservation');
    await client.evaluate(`window.fixtureThreads.rentalA=window.fixtureThreads.rentalA.filter(message=>!['persisted-catalogue','non-bot-catalogue'].includes(message._id));window.dispatchEvent(new Event('fixture-thread'))`);await wait(100);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('.chat-panel')?.textContent`), /Support conversation/, "support messages do not appear in the rental thread");
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Extend the camera');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100);
    await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
    await wait(400);
    const widgetRental = await client.evaluate(`({mutation:window.fixtureMutation,offer:!!document.querySelector('[data-testid="extension-offer"]'),href:document.querySelector('a[href*="rental=rentalA"]')?.getAttribute('href')})`);
    assert.equal(widgetRental.mutation.ref, "chat.send");
    assert.equal(widgetRental.mutation.args.bookingId, "rentalA");
    assert(widgetRental.offer && widgetRental.href.includes('rental=rentalA'), "the renter sees the estimate and a link to the owned rental request flow");
    await client.evaluate(`window.fixtureEarlyThread=true;window.fixtureWait=new Promise(resolve=>window.fixtureRelease=resolve);true`);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Early subscription question');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100); await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
    await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'early-question',sender:'renter',text:'Early subscription question'},{_id:'early-proactive',sender:'bot',text:'A proactive card'}];window.dispatchEvent(new Event('fixture-thread'))`);
    await wait(200); await client.evaluate(`window.fixtureRelease()`); await wait(250);
    assert.equal(await client.evaluate(`!!document.querySelector('.chat-panel [data-testid="gaffer-typing-indicator"]')`),true,'A proactive card does not end the waiting state');
    await client.evaluate(`window.fixtureThreads.rentalA=[...window.fixtureThreads.rentalA,{_id:'early-answer',sender:'bot',text:'Early subscription answer',gafferAnsweredRenterId:'early-question'}];window.dispatchEvent(new Event('fixture-thread'))`);await wait(250);
    assert.equal(await client.evaluate(`!!document.querySelector('.chat-panel [data-testid="gaffer-typing-indicator"]')`),false,'The recorded reply ends the waiting state');
    const ordered = await client.evaluate(`Array.from(document.querySelectorAll('.chat-panel [data-message-id]'),node=>({id:node.dataset.messageId,text:node.textContent}))`);
    assert.equal(ordered.filter(node=>node.id==='early-question').length,1,'a saved optimistic question is not duplicated');
    assert.equal(ordered.filter(node=>node.id==='early-answer'&&node.text.includes('Early subscription answer')).length,1,'the earlier subscription answer keeps its own identity after send completes');
    await client.evaluate(`window.fixtureEarlyThread=false;window.fixtureWait=null`);
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
    await wait(400);
    const supportView = await client.evaluate(`document.querySelector('.chat-panel')?.textContent`);
    assert.match(supportView, /Support conversation/);
    assert.doesNotMatch(supportView, /Rental conversation|extension estimate/, "switching threads clears the earlier rental content");
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));window.fixtureWait=new Promise(resolve=>window.fixtureRelease=resolve);true`);
    await wait(150);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Another extension');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100); await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalB'}}));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalA'}}));window.fixtureRelease();window.fixtureWait=null`);
    await wait(400);
    assert.equal(await client.evaluate(`document.querySelector('.chat-panel')?.textContent.includes('on it…')`), false, 'an A-to-B-to-A switch fences the old asynchronous reply');
    await client.evaluate(`window.fixtureLoading=true;window.fixtureAccount={token:'other-token',me:{_id:'other-account'}};window.dispatchEvent(new Event('fixture-account'))`);
    await wait(150);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('.chat-panel')?.textContent`), /Rental conversation|extension estimate/, 'the previous account is hidden while the next account thread loads');
    await client.evaluate(`window.fixtureLoading=false;window.fixtureAccount={token:'fixture-token',me:{_id:'fixture-account'}};window.dispatchEvent(new Event('fixture-account'))`);
    await wait(150);
    await client.evaluate(`window.fixtureWait=new Promise(resolve=>window.fixtureRelease=resolve);true`);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Account switch question');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100); await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
    await client.evaluate(`window.fixtureAccount=null;window.dispatchEvent(new Event('fixture-account'));window.fixtureRelease();window.fixtureWait=null`);
    await wait(400);
    assert.equal(await client.evaluate(`document.querySelector('.chat-panel')?.textContent.includes('on it…')`), false, 'signing out fences the prior account response');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('.chat-panel')?.textContent`), /Rental conversation|extension estimate/, 'sign-out clears the previous account’s private conversation');
    await client.cmd("Page.navigate", { url: origin }); await wait(350);
    await client.evaluate(`window.fetch=()=>new Promise(resolve=>window.releaseGuest=()=>resolve({ok:true,json:async()=>({reply:'Stale guest answer',cards:[]})}));document.querySelector('[aria-label="Contact us — chat with Gaffer"]').click()`);
    await wait(150);
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message Gaffer"]'),setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Guest question');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100); await client.evaluate(`document.querySelector('.chat-panel button[aria-label="Send message"]').click()`);
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,mobile:true,deviceScaleFactor:1});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('.chat-panel [data-testid="gaffer-typing-indicator"]')`);attempt++)await wait(30);
    const thinking=await client.evaluate(`(()=>{const status=document.querySelector('.chat-panel [data-testid="gaffer-typing-indicator"]'),rect=status?.getBoundingClientRect();return{visible:!!status,fit:!!status&&rect.left>=0&&rect.right<=innerWidth,hidden:status?.querySelector('[aria-hidden="true"]')!==null,announced:status?.querySelector('.sr-only')?.textContent,page:document.documentElement.scrollWidth}})()`);
    assert(thinking.visible&&thinking.fit&&thinking.hidden&&thinking.announced==='Gaffer is preparing a reply'&&thinking.page<=320,`The pending reply indicator is labelled and fits at 320px: ${JSON.stringify(thinking)}`);
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('.chat-panel [role="status"] .typing-dot')).animationName`),'none','Typing dots respect reduced motion');
    fs.writeFileSync('/tmp/dbc-gaffer-thinking-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat',{detail:{bookingId:'rentalB'}}));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'));window.releaseGuest()`);
    await wait(400);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('.chat-panel')?.textContent`), /Stale guest answer/, 'a delayed guest reply cannot cross a conversation switch');
    await client.evaluate(`localStorage.removeItem('dbc_chat_notification_offer:fixture-account')`);
    await client.cmd('Page.navigate',{url:`${origin}/auth`});await wait(350);
    await client.evaluate(`window.fixtureThreads.support=[{_id:'account-question',sender:'renter',text:'Can you help?'},{_id:'proactive-card',sender:'bot',text:'A proactive card'}];window.dispatchEvent(new Event('fixture-thread'));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
    await wait(250);assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),false,'A proactive card cannot trigger the invite before the actual answer');
    await client.evaluate(`window.fixtureThreads.support=[...window.fixtureThreads.support,{_id:'account-answer',sender:'bot',text:'Of course, what do you need?',notificationPromptAnchor:true}];window.dispatchEvent(new Event('fixture-thread'))`);
    for(let attempt=0;attempt<120&&!await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`);attempt++)await wait(50);
    for(const width of [320,390]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:1});await wait(80);
      const invitation=await client.evaluate(`(()=>{const card=document.querySelector('[aria-label="Chat notification setup"]'),box=card?.getBoundingClientRect(),actions=[...(card?.querySelectorAll('a,button')??[])].map(action=>{const rect=action.getBoundingClientRect();return{height:rect.height,left:rect.left,right:rect.right}});return{pageWidth:document.documentElement.scrollWidth,fit:!!card&&card.scrollWidth<=card.clientWidth+1,left:box?.left,right:box?.right,text:card?.innerText,actions}})()`);
      assert(invitation.fit&&invitation.pageWidth<=width&&invitation.actions.length===2&&invitation.actions.every(action=>action.height>=44&&action.left>=invitation.left-1&&action.right<=invitation.right+1),`Signed-in alert invitation fits at ${width}px: ${JSON.stringify(invitation)}`);
      assert.match(invitation.text,/iPhone or iPad, add this site to your Home Screen first/);
      fs.writeFileSync(`/tmp/dbc-account-chat-notification-invitation-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await client.evaluate(`window.fixtureThreads.support=[{_id:'later-question',sender:'renter',text:'Another question',notificationPromptAnchorOutsidePage:true},{_id:'later-card',sender:'bot',text:'A proactive card',notificationPromptAnchorOutsidePage:true}];window.dispatchEvent(new Event('fixture-thread'))`);await wait(200);
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Chat notification setup"]').length`),1,'A confirmed unloaded answer shows one independent setup banner');
    assert.equal(await client.evaluate(`document.querySelector('[data-message-id="later-card"] [aria-label="Chat notification setup"]')!==null`),false,'The setup banner is not attached to a proactive message');
    await client.evaluate(`document.querySelector('[aria-label="Chat notification setup"] button').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',modifiers:8,windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',modifiers:8,windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const link=document.querySelector('[aria-label="Chat notification setup"] a');return document.activeElement===link&&link.matches(':focus-visible')&&getComputedStyle(link).outlineStyle!=='none'})()`),'Setup action has visible keyboard focus');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[aria-label="Chat notification setup"] button');return document.activeElement===button&&button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'Dismiss action has visible keyboard focus');
    await client.evaluate(`document.querySelector('[aria-label="Chat notification setup"] button').click()`);await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),false,'Not now dismisses the account invitation');
    assert(await client.evaluate(`!!localStorage.getItem('dbc_chat_notification_offer:fixture-account')`),'Dismissal is stored for the signed-in account');
    await client.evaluate(`localStorage.removeItem('dbc_chat_notification_offer:fixture-account')`);
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-reset',{detail:'another-account'}))`);await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),false,'Another account’s reset cannot change the signed-in invitation');
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-reset',{detail:'fixture-account'}))`);await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"]')`),true,'The signed-in account sees the invitation after its own saved disable');
    await client.cmd('Page.navigate',{url:`${origin}/auth`});await wait(350);
    await client.evaluate(`window.fixtureThreads.support=[{_id:'account-question',sender:'renter',text:'Can you help?'},{_id:'account-answer',sender:'bot',text:'Of course, what do you need?',notificationPromptAnchor:true}];window.dispatchEvent(new Event('fixture-thread'));window.dispatchEvent(new CustomEvent('dbc:open-gaffer-chat'))`);
    for(let attempt=0;attempt<120&&!await client.evaluate(`!!document.querySelector('[aria-label="Chat notification setup"] a')`);attempt++)await wait(50);
    const setup=await client.evaluate(`(()=>{const link=document.querySelector('[aria-label="Chat notification setup"] a');link.addEventListener('click',event=>event.preventDefault(),{once:true});link.click();return{href:link.getAttribute('href'),pending:sessionStorage.getItem('dbc_open_chat_notification_settings'),visible:!!document.querySelector('[aria-label="Chat notification setup"]')}})()`);
    assert.deepEqual(setup,{href:'/account?conversation=general#chat',pending:'1',visible:true},'Open setup retains general support and records the navigation handoff without dismissing the invitation or claiming permission');
    console.log("PASS home search spacing, Gaffer launcher, mobile chat, and guest notification invitation ordering and handoff snapshot.");
  } finally {
    if (client) { client.close(); try { await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`); } catch {} }
    if (browser && browser.exitCode === null) { const exited = new Promise(resolve => browser.once("exit", resolve)); browser.kill(); await exited; }
    await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
