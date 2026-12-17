const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createRequire } = require("node:module");
const esbuild = require("esbuild");

const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", `${helper.slice(0, helper.indexOf("const { ConvexHttpClient }"))};return connect;`)(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const manager = process.env.SYNTHETIC_MANAGER_REPO;
if (!manager || !fs.existsSync(path.join(manager, "src/components/dashboard/CalendarStrip.tsx"))) throw Error("Set SYNTHETIC_MANAGER_REPO to the Rental Manager checkout under test.");
const managerRequire = createRequire(path.join(manager, "package.json"));
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" });
const later = new Date(Date.parse(`${today}T00:00:00.000Z`) + 2 * 86400000).toISOString().slice(0, 10);
const pending = {
  reservationId: "pending",
  kind: "pending",
  accountSlug: "dbcinema_web",
  accountColor: "emerald",
  status: "pending_review",
  orderStep: "VERIFIED",
  renterName: "Fixture renter",
  startDate: today,
  pickupDate: today,
  endDate: today,
  returnDate: today,
  pickupTime: "14:00",
  returnTime: "19:00",
  pickupMethod: "delivery",
  returnMethod: "delivery",
  imageUrl: null,
  items: ["Camera kit", "Lens kit"].map((name, i) => ({ name, itemId: String(i), imageUrl: `/item-${i}.svg`, qty: 1, resolved: true })),
};
const confirmed = { ...pending, reservationId:"confirmed", kind:"pickup", status:"confirmed", orderStep:"BOOKED_AFTER_VERIFIED", renterName:"Confirmed renter" };
const ganttItems = pending.items.map((item, index) => ({
  item_id: String(index), item_name:item.name, image_url:item.imageUrl, account_slug:null, account_color:"blue", blocks: [{
    reservation_id:"pending", logical_group_id:"pending", start_date:today, end_date:today, return_date:today,
    account_slug:"dbcinema_web", renter_name:"Fixture renter", order_step:"VERIFIED", pending_verification:true,
    pickup_time:"14:00", return_time:"19:00", pickup_method:"delivery", return_method:"delivery", progress_percent:null,
    set_tiles:pending.items.map(({ itemId, name, imageUrl }) => ({ listing_key:JSON.stringify([itemId,`first-${itemId}`]), name, image_url:imageUrl, qty:1 })),
  }],
}));
const laterTile = { listing_key:"tripod", name:"Late-arriving tripod", image_url:"/item-2.svg", qty:1 };
ganttItems[0].blocks.push({ ...ganttItems[0].blocks[0], logical_group_id:"pending-later", start_date:later, end_date:later, return_date:later,
  set_tiles:[{...ganttItems[0].blocks[0].set_tiles[0], listing_key:JSON.stringify(['0','another-line-instance'])}, laterTile] });

(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-manager-pending-calendar-"));
  const out = process.env.DBC_MANAGER_CALENDAR_VISUAL_OUTPUT || "/tmp/dbc-manager-pending-calendar-visual";
  fs.mkdirSync(out, { recursive:true });
  let server, chrome, browser;
  try {
    const aliases = {
      api: 'export const api={calendar:{getCalendarStrip:"strip",getGanttWeek:"gantt",getWeeklyCalendar:"weekly",searchCalendarInventory:"search"},accounts:{list:"accounts"},auth:{state:"auth"},websiteVerification:{context:"verification",refresh:"verificationRefresh",deliveryDetails:"delivery"}};',
      query: 'export const useQuery = (key) => window.fixture[key] ?? []; export const useStableQuery = useQuery; export const useConvexAuth = () => ({isAuthenticated:true,isLoading:false}); export const useAction = key => async () => { if (key === "verificationRefresh") return {ok:true,revision:1}; throw Error("Provider writes are unavailable in this calendar fixture"); };',
      account: 'export const useAccount=()=>({activeAccountSlug:"dbcinema_web",accounts:[]});',
      overlay: 'export const useCalendarOverlay=()=>({openCalendar(){}});',
    };
    const fixture = {
      strip: [{date:today, pickups:[confirmed], returns:[], away:[], pending:[pending], holds:[]}],
      gantt: { items:ganttItems },
      auth:{authenticated:true,isOwner:false},
      weekly: { days:[{date:today, reservations:[{reservationId:"pending",dayType:"pending"},{reservationId:"confirmed",dayType:"pickup"}]}] },
    };
    const entry = `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {CalendarStrip} from './src/components/dashboard/CalendarStrip';
      import CalendarGantt from './src/components/dashboard/CalendarGantt';
      import WeeklyCalendarCard from './src/components/dashboard/stat-cards/WeeklyCalendarCard';
      import WebsiteVerificationPanel from './src/components/dashboard/WebsiteVerificationPanel';
      window.fixture = ${JSON.stringify(fixture)};
      const ownerReview = location.search.includes('owner-review');
      if (ownerReview) {
        window.fixture.auth.isOwner = true;
        const rental = 'https://dbcinemarentals.com/admin?rental=fixture-booking';
        window.fixture.verification = { bookingStatus:'pending_verification', stockReview:false,
          verification:{provider:'didit',status:'manual_review',checks:{identity:'approved',selfie:'approved',address:'review'}},
          verificationReviewUrl:rental, websiteUrl:rental+'#messages', handoverUrl:rental+'&action=handover', handoverLabel:'Open handover plan' };
      }
      createRoot(document.getElementById('root')).render(location.search.includes('review')
        ? <main className="mx-auto max-w-lg p-4"><WebsiteVerificationPanel reservationId="pending"/></main> : location.search.includes('gantt')
        ? <CalendarGantt open onClose={()=>{}} weekStartIso="${today}" accountSlug="dbcinema_web"/>
        : <main><CalendarStrip/><WeeklyCalendarCard/></main>);
    `;
    const bundle = await esbuild.build({
      stdin:{contents:entry,resolveDir:manager,loader:"tsx"}, absWorkingDir:manager, bundle:true,
      platform:"browser", format:"iife", jsx:"automatic", write:false, outfile:path.join(temp,"fixture.js"), tsconfig:path.join(manager,"tsconfig.json"),
      plugins:[{name:"manager-calendar-ui-fixture",setup(build){
        const map = (filter, key) => build.onResolve({filter}, () => ({path:key,namespace:"calendar-fixture"}));
        map(/convex\/_generated\/api$/, "api");
        map(/^(convex\/react|@\/lib\/dashboard\/use-stable-query)$/, "query");
        map(/^@\/lib\/account-context$/, "account");
        map(/^@\/lib\/dashboard\/calendar-overlay-context$/, "overlay");
        build.onLoad({filter:/.*/,namespace:"calendar-fixture"}, args => ({contents:aliases[args.path],loader:"js"}));
      }}],
    });
    const js = bundle.outputFiles.find(file => file.path.endsWith(".js")).text;
    const moduleCss = bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "";
    const cssPath = path.join(manager, "src/app/globals.css");
    const css = (await require("postcss")([managerRequire("@tailwindcss/postcss")({ base:manager })])
      .process(fs.readFileSync(cssPath, "utf8"), {from:cssPath})).css;
    server = http.createServer((request, response) => {
      if (request.url === "/fixture.js") { response.setHeader("content-type","text/javascript"); return response.end(js); }
      if (request.url === "/fixture.css") { response.setHeader("content-type","text/css"); return response.end(css + "\n" + moduleCss); }
      if (/^\/item-[012]\.svg$/.test(request.url)) {
        response.setHeader("content-type","image/svg+xml");
        return response.end(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="48"><rect width="72" height="48" fill="${request.url.includes("0") ? "#2a7195" : "#b28751"}"/><circle cx="36" cy="24" r="13" fill="#192034" /></svg>`);
      }
      response.setHeader("content-type","text/html");
      return response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>');
    });
    await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
    const profile = path.join(temp,"chrome");
    chrome=spawn(process.env.CHROME_BIN || "/usr/bin/google-chrome",["--headless=new","--no-sandbox","--disable-gpu",
      "--disable-background-networking","--remote-debugging-port=0",`--user-data-dir=${profile}`,"about:blank"],{stdio:"ignore"});
    let port;
    for (let attempt=0;attempt<100&&!port;attempt++) {
      try { port=fs.readFileSync(path.join(profile,"DevToolsActivePort"),"utf8").split("\n")[0]; } catch { await wait(100); }
    }
    assert(port);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;
    browser=await connect();
    await browser.cmd("Page.enable");
    const until = async expression => {
      for(let attempt=0;attempt<80;attempt++){ if(await browser.evaluate(expression))return; await wait(50); }
      assert.fail(`Browser did not render ${expression}: ${await browser.evaluate(`(document.body?.innerText ?? "")`)}`);
    };
    for(const width of [390,768,1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<768});
      for(const mode of ["strip","gantt"]) {
        await browser.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?${mode}`});
        await until(`/awaiting verification/i.test((document.body?.innerText ?? "")) && [...document.images].filter(img=>/item-[01]\\.svg/.test(img.src)&&img.naturalWidth).length>=2`);
        assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"),true);
        if(mode==="strip") {
          assert.equal(await browser.evaluate(`!!document.querySelector('[aria-label="1 awaiting verification"]') && (document.body?.innerText ?? "").includes('Confirmed renter')`),true);
          const pendingCard = await browser.evaluate(`(() => {
            const badge = [...document.querySelectorAll('span')].find(el => el.textContent.trim().toLowerCase() === 'awaiting verification');
            const card = badge?.parentElement?.parentElement?.parentElement;
            return card && { text: card.innerText, images: [...card.querySelectorAll('img')].filter(img => img.naturalWidth).length,
              actions: [...card.querySelectorAll('a,button')].map(button => button.textContent.trim()) };
          })()`);
          assert.ok(pendingCard?.text.includes('Fixture renter'));
          assert.equal(pendingCard.images, 2);
          assert.ok(!/pickup|return|progress/i.test(pendingCard.text));
          assert.deepEqual(pendingCard.actions, []);
        } else {
          assert.equal(await browser.evaluate(`!document.querySelector('.gantt-next-pulse, .gantt-today-glow')`),true);
          await until(`[...document.images].some(img=>img.title==='Late-arriving tripod'&&img.naturalWidth)`);
          assert.deepEqual(await browser.evaluate(`[...document.images].map(img=>img.title).filter(title=>['Camera kit','Lens kit','Late-arriving tripod'].includes(title)).sort()`),['Camera kit','Late-arriving tripod','Lens kit'],`A website listing photo appears just once across its staggered Gantt rows at ${width}px`);
          await browser.evaluate(`[...document.querySelectorAll('[title]')].find(el=>el.title.includes('Fixture renter')&&el.title.includes('Awaiting verification')).click()`);
          await until(`(document.body?.innerText ?? "").includes('Planned pickup') && (document.body?.innerText ?? "").includes('Planned return')`);
          assert.ok(!await browser.evaluate(`(document.body?.innerText ?? "").includes('Progress')`));
        }
        const shot=await browser.cmd("Page.captureScreenshot",{format:"png"});
        fs.writeFileSync(path.join(out,`manager-pending-${mode}-${width}.png`),Buffer.from(shot.data,"base64"));
      }
      await browser.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?owner-review`});
      await until(`[...document.links].some(link=>link.textContent==='Review verification')`);
      assert.deepEqual(await browser.evaluate(`(()=>{const links=[...document.links];return ['Review verification','Open handover plan','Open website rental chat'].map(label=>links.find(link=>link.textContent===label)?.href);})()`), [
        'https://dbcinemarentals.com/admin?rental=fixture-booking',
        'https://dbcinemarentals.com/admin?rental=fixture-booking&action=handover',
        'https://dbcinemarentals.com/admin?rental=fixture-booking#messages',
      ]);
      assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"),true);
      const reviewShot=await browser.cmd("Page.captureScreenshot",{format:"png"});
      fs.writeFileSync(path.join(out,`manager-verification-review-${width}.png`),Buffer.from(reviewShot.data,"base64"));
    }
    await browser.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?review`});
    await until(`(document.body?.innerText ?? "").includes('controls are private')`);
    assert.equal(await browser.evaluate(`[...document.links].some(link=>link.textContent==='Review verification')`),false);
    console.log(`PASS Manager calendar strip, weekly count and Gantt detail at 390/768/1440 px, screenshots: ${out}`);
  } finally {
    if(browser)browser.close();
    if(chrome&&chrome.exitCode===null){const exited=new Promise(resolve=>chrome.once("exit",resolve));chrome.kill();await exited;}
    if(server)await new Promise(resolve=>server.close(resolve));
    await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
})().catch(error=>{console.error(error.stack??error);process.exitCode=1;});
