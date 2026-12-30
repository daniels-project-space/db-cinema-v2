const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
/** Real listing booking controls in a local browser fixture; no live catalogue, inventory or payment calls. */
const fs = require("node:fs"), path = require("node:path"), http = require("node:http"), os = require("node:os"), assert = require("node:assert/strict"), postcss = require("postcss");
const root = path.resolve(__dirname, ".."), entry = root + "/scripts/fixtures/date-only-booking.tsx", work = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-date-only-browser-"));
let globalCss;
const membershipSource = fs.readFileSync(root + "/scripts/test-membership-browser.cjs", "utf8"), connect = new Function("require", membershipSource.slice(0, membershipSource.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const addDaysIso = (iso, count) => { const date = new Date(`${iso}T00:00:00.000Z`); date.setUTCDate(date.getUTCDate() + count); return date.toISOString().slice(0, 10); };
let server, chrome, browser;
(async () => {
  globalCss = await postcss([require("@tailwindcss/postcss")({ base: root })]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const esbuild = require("esbuild"), entryRef = JSON.stringify(entry);
  const provider = `import {useFixtureQuery,useFixtureQueries,useFixtureAction,useFixtureMutation,useFixtureConvex,useFixtureCart,useFixtureAccount} from ${entryRef}; export const useQuery=useFixtureQuery,useQueries=useFixtureQueries,useAction=useFixtureAction,useMutation=useFixtureMutation,useConvex=useFixtureConvex;`;
  const modules = {
    "convex/react": provider,
    "_generated/api": "const refs=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});export const api=refs,internal=refs;",
    "components/cart/CartProvider": "export type CartItem=any;export const useCart=()=>window.fixture.getCart();",
    "components/account/AccountProvider": "export const useAccount=()=>({me:null,token:null});",
    "components/SmartImage": "import React from 'react';export function SmartImage({alt='',className=''}){return React.createElement('span',{className,'aria-label':alt});}",
    "TimeSlotPicker.module.css": "export default {field:'field',label:'label',trigger:'trigger',selected:'selected',fullPrompt:'fullPrompt',mobilePrompt:'mobilePrompt',chevron:'chevron',menu:'menu',caption:'caption',slots:'slots',option:'option',active:'active',chosen:'chosen'};",
  };
  await esbuild.build({ entryPoints: [entry], outfile: work + "/fixture.js", bundle: true, platform: "browser", format: "iife", jsx: "automatic", tsconfig: root + "/tsconfig.json", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" }, logLevel: "silent", plugins: [{ name: "isolated-booking-fixture", setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/(cart\/CartProvider|account\/AccountProvider|SmartImage)|\.\/(CartProvider|TimeSlotPicker\.module\.css))$/ }, args => {
      const key = args.path.includes("_generated/api") ? "_generated/api" : args.path.replace(/^@\//, "");
      const pathKey = key === "./CartProvider" ? "components/cart/CartProvider" : key.endsWith("TimeSlotPicker.module.css") ? "TimeSlotPicker.module.css" : key;
      if (!(pathKey in modules)) throw Error("Missing fixture module alias: " + args.path);
      return { path: pathKey, namespace: "booking-fixture" };
    });
    build.onLoad({ filter: /.*/, namespace: "booking-fixture" }, args => ({ contents: modules[args.path], loader: args.path.endsWith(".css") ? "js" : "tsx", resolveDir: root }));
  }}] });
  server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") { response.setHeader("content-type", "application/javascript"); response.end(fs.readFileSync(work + "/fixture.js")); return; }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); response.end(globalCss.css); return; }
    response.setHeader("content-type", "text/html"); response.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = work + "/chrome-profile", executable = process.env.DBC_CHROMIUM_PATH || "/snap/bin/chromium", port = process.env.DBC_DATE_ONLY_CDP_PORT || "9238";
  chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: executable, debuggingPort: port, extraFlags: ["--remote-debugging-address=127.0.0.1"] })).chrome;
  process.env.DBC_CDP_URL = "http://127.0.0.1:" + port;
  let endpointReady = false;
  for (let i = 0; i < 100 && !endpointReady; i++) { if (chrome.exitCode !== null) throw Error("Chromium exited before its local debugging endpoint started"); try { endpointReady = (await fetch(process.env.DBC_CDP_URL + "/json/version")).ok; } catch {} if (!endpointReady) await wait(100); }
  assert(endpointReady, "Chromium exposes its local debugging endpoint");
  browser = await connect("http://127.0.0.1:" + server.address().port); await browser.cmd("Page.enable"); await browser.cmd("Runtime.enable");
  const errors = []; browser.on(message => { if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text); });
  async function until(expression, label) { for (let i = 0; i < 150; i++) { if (await browser.evaluate(expression)) return; await wait(100); } const state = await browser.evaluate("JSON.stringify({url:location.href,root:document.querySelector('#root')?.innerHTML.slice(-1200),body:document.body.innerText.slice(-1200),basket:window.fixture?.getBasket(),queries:window.fixture?.queryLog})"); throw Error(label + ": " + state + " browserErrors=" + JSON.stringify(errors)); }
  async function click(expression, label) { await until("!!(" + expression + ")", label + " exists"); await browser.evaluate("(" + expression + ").click()"); }
  const visualOutput = path.join(os.tmpdir(), "dbc-duration-offer-visual"); fs.mkdirSync(visualOutput, { recursive: true });
  async function captureDuration(name, width, mobile) {
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile });
    await browser.evaluate("document.querySelector('[data-testid=booking-duration-control]')?.scrollIntoView({block:'center',behavior:'instant'})");
    await wait(120);
    const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(visualOutput, name), Buffer.from(screenshot.data, "base64"));
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  }
  await until("!!document.querySelector('[data-testid=calendar-next-month]')", "Listing booking calendar renders");
  assert.equal(await browser.evaluate("!!document.querySelector('[data-checkout-item-times],input[type=time],[data-testid=rental-handover-time]')"), false, "Browse starts with date selection only");
  for (const [status,expected] of [["failed","At checkout"],["waiting","At checkout"],["ready","No hold"]]) {
    await browser.evaluate(`window.fixture.setBookingPolicy(${JSON.stringify(status)})`);
    await until(`document.querySelector('[data-testid=mobile-security-details] summary')?.textContent.includes(${JSON.stringify(expected)}) && !!document.querySelector('[data-testid=calendar-next-month]')`, "Booking policy never blocks the calendar and never guesses a hold");
    if (status === "failed") {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true });
      await click("document.querySelector('[data-testid=mobile-security-details] summary')", "Read rental security on mobile");
      assert.match(await browser.evaluate("document.querySelector('[data-testid=mobile-security-details]').innerText"), /See the rental security terms at checkout before you pay/);
      await browser.evaluate("document.querySelector('[data-testid=mobile-security-details]').scrollIntoView({block:'end',behavior:'instant'})");
      const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(path.join(visualOutput, "rental-security-unavailable-mobile.png"), Buffer.from(screenshot.data, "base64"));
      await click("document.querySelector('[data-testid=mobile-security-details] summary')", "Close rental security details");
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    }
  }
  const requestedDate = new Date(Date.now() + 60 * 86400000);
  const monthLastDay = new Date(Date.UTC(requestedDate.getUTCFullYear(), requestedDate.getUTCMonth() + 1, 0)).getUTCDate();
  if (requestedDate.getUTCDate() + 2 > monthLastDay) requestedDate.setUTCDate(monthLastDay - 2);
  const requestedIso = requestedDate.toISOString().slice(0, 10), targetMonth = requestedDate.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  let visibleMonth = await browser.evaluate("document.querySelector('[data-testid=calendar-next-month]').parentElement.querySelector('.font-display').innerText.trim()");
  for (let attempt = 0; visibleMonth !== targetMonth && attempt < 15; attempt++) {
    await click("document.querySelector('[data-testid=calendar-next-month]')", "Next month");
    await until("document.querySelector('[data-testid=calendar-next-month]').parentElement.querySelector('.font-display').innerText.trim()!==" + JSON.stringify(visibleMonth), "Calendar month changes");
    visibleMonth = await browser.evaluate("document.querySelector('[data-testid=calendar-next-month]').parentElement.querySelector('.font-display').innerText.trim()");
  }
  assert.equal(visibleMonth, targetMonth, "The renter can browse to the selected future date");
  const day = String(requestedDate.getDate());
  const dateTitle = day => "[...document.querySelectorAll('[data-testid=calendar-day]')].find(item=>item.textContent.trim()===" + JSON.stringify(day) + ")?.title";
  await browser.evaluate("window.fixture.setOccupiedStockDate(" + JSON.stringify(requestedIso) + ");window.dispatchEvent(new Event('focus'))");
  await until("(" + dateTitle(day) + "||'').includes('Unavailable')","A reservation marks the selected calendar day unavailable");
  const readsWithReservation = await browser.evaluate("window.fixture.calendarRequests.length");
  await browser.evaluate("window.fixture.pauseNextCalendarRefresh=true;window.fixture.setOccupiedStockDate(null)");
  await until("window.fixture.calendarRequests.length===" + (readsWithReservation + 1) + "&&!!window.fixture.finishCalendarRefresh","Released live stock promptly starts one stock refresh");
  assert.match(await browser.evaluate(dateTitle(day)),/Unavailable/,"The previously blocked day stays marked until a fresh receipt");
  await browser.evaluate("window.fixture.finishCalendarRefresh()");
  await until("!/Unavailable|fresh check/.test(" + dateTitle(day) + "||'')","The stock receipt restores the released calendar day");
  assert.equal(await browser.evaluate("window.fixture.calendarRequests.length"),readsWithReservation + 1,"A released day does not loop extra refreshes");
  await browser.evaluate(`(() => {
    const fixture=window.fixture;
    fixture.finishCalendarRefresh=null;
    fixture.pauseNextCalendarRefresh=true;
    window.originalCalendarTimeout=window.setTimeout;
    window.setTimeout=(fn,ms,...args)=>window.originalCalendarTimeout(fn,ms===20000?140:ms,...args);
    fixture.setOccupiedStockDate(${JSON.stringify(requestedIso)});
    window.dispatchEvent(new Event('focus'));
    window.setTimeout=window.originalCalendarTimeout;
  })()`);
  await until("!!window.fixture.finishCalendarRefresh && document.body.innerText.includes('Some dates need a stock check')","A stalled calendar refresh exposes availability retry");
  assert.match(await browser.evaluate(dateTitle(day)),/Unavailable/,"The failed refresh leaves known booked dates blocked");
  await browser.evaluate("window.fixture.setOccupiedStockDate(null)");
  await click("[...document.querySelectorAll('button')].find(button=>button.innerText.trim()==='Retry availability')", "Retry stalled calendar stock");
  await until("window.fixture.calendarRequests.length===" + (readsWithReservation + 3) + "&&!document.body.innerText.includes('Some dates need a stock check')","Retry completes on the same calendar");
  await browser.evaluate("window.fixture.finishCalendarRefresh()");
  await browser.evaluate("window.fixture.setUnknownStockDate(" + JSON.stringify(addDaysIso(requestedIso,1)) + ")");
  await until("(" + dateTitle(String(requestedDate.getDate()+1)) + "||'').includes('fresh check')", "The affected day shows uncertain stock rather than being marked unavailable");
  assert.doesNotMatch(await browser.evaluate(dateTitle(day)),/Unavailable|fresh check/,"Other dates remain selectable with an uncertain day in the month");
  await browser.evaluate("window.dispatchEvent(new Event('focus'))");
  await until("!document.body.innerText.includes('Checking available dates…')", "The calendar stores the partial stock receipt");
  await browser.evaluate("window.fixture.setCalendarQueryFailure(true)");
  await until("document.body.innerText.includes('Some dates need a stock check')", "The stock subscription failure is visible");
  assert.match(await browser.evaluate(dateTitle(String(requestedDate.getDate()+1))),/fresh check/,"The most recent uncertain day does not turn into a definite stock verdict during a subscription failure");
  await browser.evaluate("window.fixture.setUnknownStockDate(null)");
  await browser.evaluate("window.fixture.setCalendarQueryFailure(false)");
  await until("!document.body.innerText.includes('Some dates need a stock check')", "The fresh stock receipt clears the old uncertainty");
  await browser.evaluate(`(() => {
    window.beforeLiveReadTimeout = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => window.beforeLiveReadTimeout(fn, delay === 15000 ? 160 : delay, ...args);
    window.fixture.stallCurrentCalendarRead();
  })()`);
  await until("!!document.querySelector('[data-testid=retry-calendar-stock]')", "A silent live calendar read eventually offers retry");
  assert.doesNotMatch(await browser.evaluate(dateTitle(day)), /Unavailable/, "A stalled read does not mark a previously free date booked");
  await browser.evaluate("document.querySelector('[data-testid=retry-calendar-stock]').scrollIntoView({block:'center',behavior:'instant'})");
  await captureDuration("calendar-stock-retry-mobile.png", 390, true);
  await browser.evaluate("window.setTimeout=window.beforeLiveReadTimeout;window.fixture.pauseNextCalendarRefresh=true");
  await click("document.querySelector('[data-testid=retry-calendar-stock]')", "Retry stalled live calendar read");
  await until(`window.fixture.queryLog.some(entry => entry.key === 'availability.forCalendar' &&
    entry.args.readAttempt > window.fixture.stalledCalendarReadAttempt) && !!window.fixture.finishCalendarRefresh`, "Retry starts a new subscription and refresh");
  await until("document.body.innerText.includes('Checking available dates…')", "Retry waits for fresh stock even after the subscription returns");
  await browser.evaluate("window.fixture.finishCalendarRefresh()");
  await until("!document.body.innerText.includes('Checking available dates…')&&!document.querySelector('[data-testid=retry-calendar-stock]')", "A fresh receipt completes live read recovery");
  await browser.evaluate(`window.fixture.finishCalendarRefresh=undefined;
    window.fixture.pauseNextCalendarRefresh=true;window.dispatchEvent(new Event('focus'))`);
  await until("!!window.fixture.finishCalendarRefresh", "The first visit has a stock refresh in flight");
  await browser.evaluate("window.finishEarlierMonthRefresh=window.fixture.finishCalendarRefresh;window.fixture.finishCalendarRefresh=undefined");
  await click("document.querySelector('[data-testid=calendar-next-month]')", "Visit the next month while the refresh is pending");
  await until(`window.fixture.calendarRequests.at(-1)?.monthStart===${Date.UTC(requestedDate.getFullYear(),requestedDate.getMonth()+1,1)}`, "Next month starts its own stock refresh");
  await browser.evaluate("window.fixture.pauseNextCalendarRefresh=true");
  await click("document.querySelector('[data-testid=calendar-previous-month]')", "Return to the first month");
  await until("!!window.fixture.finishCalendarRefresh", "The second visit starts a fresh stock check");
  await browser.evaluate("window.finishEarlierMonthRefresh()");
  await wait(100);
  assert.equal(await browser.evaluate("document.body.innerText.includes('Checking available dates…')"), true,
    "The earlier refresh cannot mark a later visit ready");
  await browser.evaluate("window.fixture.finishCalendarRefresh()");
  await until("!document.body.innerText.includes('Checking available dates…')", "Only the current visit's receipt finishes checking");
  await browser.evaluate("window.fixture.setMinimumDays(3)");
  const dayClicked = await browser.evaluate("(()=>{const button=[...document.querySelectorAll('[data-testid=calendar-day]')].find(item=>item.textContent.trim()===" + JSON.stringify(day) + ");if(!button)return false;button.click();return true})()");
  assert.equal(dayClicked, true, "The calendar day is clickable");
  await until("window.fixture.queryLog.some(entry=>entry.key==='availability.forCalendar'&&entry.args.rangeStart===" + Date.parse(requestedIso+"T00:00:00Z") + ")", "Return search uses the scoped live query");
  await until("window.fixture.calendarRequests.some(request=>request.rangeStart===" + Date.parse(requestedIso+"T00:00:00Z") + ")", "Choosing pickup refreshes stock for that return search");
  const shortReturn = String(requestedDate.getDate()+1), suitableReturn = String(requestedDate.getDate()+2);
  const returnTitle = day => "[...document.querySelectorAll('[data-testid=calendar-day]')].find(item=>item.textContent.trim()===" + JSON.stringify(day) + ")?.title";
  await until("(" + returnTitle(shortReturn) + "||'').includes('Unavailable')", "The calendar marks the shorter period as unavailable");
  assert.doesNotMatch(await browser.evaluate(returnTitle(suitableReturn)),/Unavailable/,"The next suitable return stays selectable even when a shorter period cannot be booked");
  await browser.evaluate("window.fixture.setMinimumDays(1)");
  await until("document.querySelector('[data-testid=booking-add-to-kit]')&&!document.querySelector('[data-testid=booking-add-to-kit]').disabled", "Date selection enables Add to kit without an exact time");
  await browser.evaluate("window.fixture.setPricesReady(false)");
  await until("document.querySelector('[data-testid=booking-add-to-kit]')?.disabled && document.body.innerText.includes('Checking the live price')", "Pending live prices disable booking and explain the wait");
  assert.equal(await browser.evaluate("!!document.querySelector('[data-testid=booking-rental-total]')"), false, "Do not display a stale rental total while the live listing loads");
  await browser.evaluate("window.fixture.setPricesReady(true)");
  await until("!document.querySelector('[data-testid=booking-add-to-kit]').disabled && !!document.querySelector('[data-testid=booking-rental-total]')", "Live price restores the quote and booking action");
  await until("document.querySelector('[data-testid=booking-duration-increase]')&&!document.querySelector('[data-testid=booking-duration-increase]').disabled", "Selected dates expose a live-availability duration stepper");
  await browser.evaluate(`(() => {
    window.oneDayStockTimeout = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => window.oneDayStockTimeout(fn, delay === 15000 ? 160 : delay, ...args);
    window.fixture.stallSelectedStockReads(['extension']);
  })()`);
  const durationRetry = "document.querySelector('[data-testid=booking-duration-stock] button')";
  await until(`!!${durationRetry}`, "The one-day selection offers a retry when its next-day stock read stalls");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-duration-increase]').disabled"), true);
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()"), "Add to kit", "The one-day rental is still bookable");
  await captureDuration("one-day-retry-320.png", 320, true);
  for (const control of ["booking-duration-increase", "booking-duration-decrease"]) {
    assert.ok(await browser.evaluate(`document.querySelector('[data-testid="${control}"]').getBoundingClientRect().height >= 44`));
  }
  await click(durationRetry, "Retry next-day availability");
  await until("!document.querySelector('[data-testid=booking-duration-increase]').disabled", "A fresh next-day read restores the duration action");
  await browser.evaluate("window.setTimeout=window.oneDayStockTimeout");
  await click("document.querySelector('[data-testid=booking-duration-increase]')", "Add a second rental day");
  await until("document.querySelector('[data-testid=booking-rental-total]')?.innerText.trim()==='£200'", "A second day updates the displayed rental total");
  await browser.evaluate("window.fixture.setMinimumDays(3)");
  await until("document.querySelector('[data-testid=booking-add-to-kit]').disabled&&document.querySelector('[data-testid=booking-third-day-offer]')?.innerText.includes('3-day minimum')", "A shorter selection clearly explains the listing minimum and cannot be added");
  const minimumThree=await browser.evaluate(`document.querySelector('[data-testid="booking-third-day-offer"]')?.textContent`);
  assert.match(minimumThree||"",/3-day minimum.*add one day for £270 total and save £30 against three daily rates/i,"The minimum offer shows the qualifying total and its true discount against three daily rates");
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="booking-rental-total"]')`),false,"An invalid two-day selection has no quoted total");
  await until("document.querySelector('[data-testid=booking-minimum-status]')?.innerText.includes('minimum rental length')", "Available stock does not imply a shorter-than-minimum rental can be added");
  assert.doesNotMatch(await browser.evaluate("document.body.innerText"), /Available for these dates/, "The positive availability badge is hidden while the minimum is unmet");
  assert.doesNotMatch(await browser.evaluate("document.body.innerText"),/Choose at least 3 rental days/,"The qualifying offer carries the minimum once");
  await browser.evaluate("window.fixture.setExtensionAvailable(false)");
  await until("document.querySelector('[data-testid=booking-third-day-offer]')?.innerText.includes('3-day minimum · Choose dates with three available days')","When a third day is unavailable, state the minimum plainly without the misleading extension error");
  assert.doesNotMatch(await browser.evaluate("document.querySelector('[data-testid=booking-third-day-offer]').innerText"),/can’t be extended|not available in this kit/i,"The minimum offer does not blame a kit-level extension failure");
  await browser.evaluate("window.fixture.setExtensionAvailable(true)");
  await until("document.querySelector('[data-testid=booking-third-day-offer]')?.innerText.includes('£270 total')","Wait for the minimum offer after stock recovers");
  await captureDuration("three-day-minimum-mobile.png", 390, true);
  await captureDuration("three-day-minimum-320.png", 320, true);
  await captureDuration("three-day-minimum-desktop.png", 1440, false);
  await browser.evaluate("window.fixture.setMinimumDays(4)");
  await until("document.body.innerText.includes('Choose at least 4 rental days')","Four-day minimum is reflected");
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="booking-third-day-offer"]')`),false,"A three-day offer is omitted when at least four days are required");
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[aria-label="Multi-day rental rates"]')?.textContent||""`),/3-day/i,"Unbookable term rates are also hidden from the pricing ladder");
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="booking-duration-increase"]')?.disabled`),false,"The renter can still increase the duration to the minimum");
  await browser.evaluate("window.fixture.setMinimumDays(1)");
  await until("!document.querySelector('[data-testid=booking-add-to-kit]').disabled", "Changing to an eligible minimum restores the add action");
  await until("document.querySelector('[data-testid=booking-third-day-offer]')?.innerText.includes('£70 more')", "Two selected days show the third-day offer");
  await browser.evaluate("window.fixture.setThreeDayTotal(180)");
  await until("document.querySelector('[data-testid=booking-third-day-offer]')?.innerText.includes('£20 less in total')", "A lower three-day total shows how much less the renter pays");
  assert.doesNotMatch(await browser.evaluate("document.querySelector('[data-testid=booking-third-day-offer]').innerText"),/save £/i,"Do not combine a lower total with a second, differently based saving");
  await browser.evaluate("window.fixture.setThreeDayTotal(200)");
  await until("document.querySelector('[data-testid=booking-third-day-offer]')?.innerText.includes('the same total')","Equal two- and three-day totals are clear");
  await browser.evaluate("window.fixture.setThreeDayTotal(270)");
  const twoDayOffer = await browser.evaluate("document.querySelector('[data-testid=booking-third-day-offer]').innerText");
  assert.match(twoDayOffer, /save £30 against three daily rates/i, "The third-day prompt discloses the saving against daily rates");
  await captureDuration("two-day-offer-mobile.png", 390, true);
  await browser.evaluate("window.fixture.addUnavailablePeriod()");
  await until("document.querySelector('[data-testid=booking-third-day-offer]')?.innerText.includes('save £30') && document.querySelector('[data-testid=booking-duration-increase]')?.disabled===false && document.body.innerText.includes('Available for these dates')", "An unavailable booking request for a separate period does not suppress the current listing or its offer");
  assert.equal(await browser.evaluate("window.fixture.getBasket()[0]?.key"), "prior-request");
  await browser.evaluate("window.fixture.clearBasket()");
  await browser.evaluate("window.fixture.setCartQueryFailure(true)");
  await until("!!document.querySelector('[data-testid=booking-retry-selection-stock]')&&!!document.querySelector('[data-testid=calendar-day]')", "Stock lookup errors leave the booking controls in place with a retry");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()"),"Add request to kit","A failed stock lookup keeps the option to save a request");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-duration-increase]').disabled"),true,"A failed lookup cannot advertise available extra days");
  assert.doesNotMatch(await browser.evaluate("document.body.innerText"),/Injected gear stock query failure/);
  await browser.evaluate("window.fixture.cartQueryFailure=false");
  await click("document.querySelector('[data-testid=booking-retry-selection-stock]')", "Retry selected-date stock");
  await until("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()==='Add to kit'&&document.querySelector('[data-testid=booking-duration-increase]')?.disabled===false","Retry restores selected-date and extra-day availability");
  await browser.evaluate(`(() => {
    window.beforeSelectedStockTimeout = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => window.beforeSelectedStockTimeout(fn, delay === 15000 ? 160 : delay, ...args);
    window.fixture.stallSelectedStockReads(['extension']);
  })()`);
  await until("!!document.querySelector('[data-testid=booking-third-day-offer] button')", "A silent extra-day read offers a retry");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-duration-increase]').disabled"), true, "Unverified extra day cannot be selected");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()"), "Add to kit", "A stalled extra day leaves the confirmed two-day selection available");
  await click("document.querySelector('[data-testid=booking-third-day-offer] button')", "Retry the silent extra-day read");
  await until("document.querySelector('[data-testid=booking-duration-increase]')?.disabled===false", "A fresh read restores the third-day offer");
  await browser.evaluate("window.fixture.stallSelectedStockReads(['fit'])");
  await until("!!document.querySelector('[data-testid=booking-retry-selection-stock]')", "A silent selected-date read offers a retry");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()"), "Add request to kit", "Unconfirmed dates remain eligible for a stock-checked basket request");
  await browser.evaluate("window.setTimeout=window.beforeSelectedStockTimeout");
  await click("document.querySelector('[data-testid=booking-retry-selection-stock]')", "Retry the silent selected-date read");
  await until("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()==='Add to kit'", "Fresh stock restores normal add to kit");
  await browser.evaluate("window.fixture.setExtensionAvailable('refresh')");
  await until("document.querySelector('[data-testid=booking-duration-increase]')?.disabled===true && document.querySelector('[data-testid=booking-third-day-offer]')?.innerText.includes('Stock check needs a refresh')", "Unconfirmed extension stock shows a refresh state instead of claiming the dates are unavailable");
  await browser.evaluate("window.fixture.retrySelectionReads=window.fixture.queryLog.length;window.fixture.retryCalendarReads=window.fixture.calendarRequests.length");
  await click("document.querySelector('[data-testid=booking-third-day-offer] button')", "Retry extra-day stock");
  await until("window.fixture.calendarRequests.length>window.fixture.retryCalendarReads && window.fixture.queryLog.slice(window.fixture.retrySelectionReads).filter(entry=>entry.key==='availability.forCartLines').length>=2", "Retry refreshes both the calendar and the two selected-window queries");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-duration-increase]').disabled"),true,"Retry keeps the extra day blocked until confirmed");
  await browser.evaluate("window.fixture.setExtensionAvailable(false)");
  await until("document.querySelector('[data-testid=booking-duration-increase]')?.disabled===true&&document.querySelector('[data-testid=booking-third-day-offer]')?.innerText.includes('can’t be extended')", "The extra-day offer fails closed when whole-kit stock is unavailable");
  assert.equal(await browser.evaluate("!!document.querySelector('[data-testid=booking-apply-third-day]')"), false);
  await browser.evaluate("window.fixture.setExtensionAvailable(true)");
  await until("document.querySelector('[data-testid=booking-duration-increase]')?.disabled===false&&document.querySelector('[data-testid=booking-third-day-offer]')?.innerText.includes('save £30')", "The duration option returns after live stock becomes available");
  await captureDuration("apply-third-day-320.png", 320, true);
  await captureDuration("apply-third-day-desktop.png", 1440, false);
  await click("document.querySelector('[data-testid=booking-apply-third-day]')", "Apply the third rental day from the offer");
  await until("document.querySelector('[data-testid=booking-rental-total]')?.innerText.trim()==='£270'&&document.querySelector('[data-testid=booking-duration-saving]')?.innerText.includes('save £30')", "The 3-day discount and new price update immediately");
  assert.equal(await browser.evaluate("!!document.querySelector('[data-testid=booking-apply-third-day]')"), false);
  await captureDuration("three-day-discount-desktop.png", 1440, false);
  await click("document.querySelector('[data-testid=booking-duration-decrease]')", "Remove one rental day");
  await until("document.querySelector('[data-testid=booking-rental-total]')?.innerText.trim()==='£200'", "Removing one day recalculates the price without stale savings");
  await click("document.querySelector('[data-testid=booking-duration-increase]')", "Restore the discounted third day");
  await until("document.querySelector('[data-testid=booking-rental-total]')?.innerText.trim()==='£270'", "Restoring the day reapplies the duration price exactly once");
  assert.equal(await browser.evaluate("!!document.querySelector('[data-checkout-item-times],input[type=time],[data-testid=rental-handover-time]')"), false, "Selecting rental dates still does not expose exact-time selectors");
  await browser.evaluate("window.fixture.setSelectionStock('checking')");
  await until("document.body.innerText.includes('Checking availability')", "The selected dates show that availability is still loading");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()"),"Add request to kit","Pending stock must not present the add as checked availability");
  for (const stock of ["unknown","unavailable"]) {
    await browser.evaluate("window.fixture.setSelectionStock(" + JSON.stringify(stock) + ")");
    await until("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()==='Add request to kit'", "The renter can save dates that need to be checked");
    assert.match(await browser.evaluate("document.body.innerText"),/These dates need a check/);
  }
  await click("document.querySelector('[data-testid=booking-add-to-kit]')", "Save unavailable dates as a request");
  await until("window.fixture.getBasket().length===1", "Saving an unavailable request preserves the selected dates in the basket");
  assert.equal(await browser.evaluate("window.fixture.getBasket()[0].start"),requestedIso);
  await browser.evaluate("window.fixture.clearBasket()");
  await browser.evaluate("window.fixture.setSelectionStock('checked')");
  await until("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()==='Add to kit'", "The ordinary add action returns once stock is checked");
  await browser.evaluate("window.fixture.setSelectedDates('2020-01-01','2020-01-02')");
  await until("document.body.innerText.includes('The pickup date has passed')", "An open gear view explains an elapsed pickup date");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-add-to-kit]').disabled"),true,"An elapsed pickup cannot be saved from the gear page");
  assert.equal(await browser.evaluate("!!document.querySelector('[data-testid=booking-third-day-offer]')"),false,"An elapsed two-day selection does not wait on a third-day stock check");
  await browser.evaluate("window.fixture.setSelectedDates(" + JSON.stringify(requestedIso) + "," + JSON.stringify(addDaysIso(requestedIso,365)) + ")");
  await until("document.querySelector('[data-testid=booking-add-to-kit]')?.disabled===false", "A rental at the supported duration limit can still be saved");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-duration-increase]').disabled"),true,"The duration control cannot offer a month-spanning extension past the supported limit");
  await browser.evaluate("window.fixture.setSelectedDates(" + JSON.stringify(requestedIso) + "," + JSON.stringify(addDaysIso(requestedIso,2)) + ")");
  await browser.evaluate("window.fixture.setAddMode('fail')");
  await click("document.querySelector('[data-testid=booking-add-to-kit]')", "Attempt a failed add");
  await until("document.querySelector('[role=alert]')?.innerText.includes('Check your kit before trying again')", "An uncertain add is shown without claiming success or encouraging a blind retry");
  assert.equal(await browser.evaluate("window.fixture.getBasket().length"), 0);
  await browser.evaluate("window.fixture.setSelectedDates(" + JSON.stringify(addDaysIso(requestedIso,1)) + "," + JSON.stringify(addDaysIso(requestedIso,3)) + ")");
  await until("!document.querySelector('[role=alert]')?.innerText.includes('Check your kit before trying again')", "Choosing new dates clears the error for the previous dates");
  await browser.evaluate("window.fixture.setSelectedDates(" + JSON.stringify(requestedIso) + "," + JSON.stringify(addDaysIso(requestedIso,2)) + ")");
  await until("!document.querySelector('[role=alert]') && !document.querySelector('[data-testid=booking-add-to-kit]').disabled", "Returning to the original dates does not restore the old error");
  await browser.evaluate("window.fixture.setAddMode('wait')");
  await click("document.querySelector('[data-testid=booking-add-to-kit]')", "Queue an add before changing dates");
  await until("document.querySelector('[data-testid=booking-add-to-kit]')?.innerText.includes('Adding')", "The earlier add is pending");
  const changedPickup = addDaysIso(requestedIso, 1);
  await browser.evaluate("window.fixture.setSelectedDates(" + JSON.stringify(changedPickup) + "," + JSON.stringify(addDaysIso(requestedIso,3)) + ")");
  await until("window.fixture.queryLog.at(-1)?.args.items?.at(-1)?.start===" + Date.parse(changedPickup + "T00:00:00Z"), "The intervening dates reach the booking panel");
  await browser.evaluate("window.fixture.setSelectedDates(" + JSON.stringify(requestedIso) + "," + JSON.stringify(addDaysIso(requestedIso,2)) + ")");
  await until("window.fixture.queryLog.at(-1)?.args.items?.at(-1)?.start===" + Date.parse(requestedIso + "T00:00:00Z"), "The original dates are selected again");
  await browser.evaluate("window.fixture.releaseAdd()");
  await until("!document.querySelector('[data-testid=booking-add-to-kit]')?.innerText.includes('Adding')", "The superseded add settles");
  assert.equal(await browser.evaluate("window.fixture.getBasket().length"), 0, "Restoring the original dates does not revive a stale add");
  assert.equal(await browser.evaluate("!!document.querySelector('[role=alert]')"), false, "The stale action does not show an error on the new selection");
  await browser.evaluate("window.fixture.setAddMode('wait')");
  await click("document.querySelector('[data-testid=booking-add-to-kit]')", "Start an asynchronous add");
  await until("document.querySelector('[data-testid=booking-add-to-kit]')?.disabled && document.querySelector('[data-testid=booking-add-to-kit]')?.innerText.includes('Adding')", "The add control stays disabled while the update is pending");
  assert.equal(await browser.evaluate("window.fixture.getBasket().length"), 0);
  await browser.evaluate("window.fixture.releaseAdd()");
  await browser.evaluate("window.fixture.setAddMode('normal')");
  await until("window.fixture.getBasket().length===1", "Selected listing is added to the basket");
  const added = await browser.evaluate("window.fixture.getBasket()[0]");
  assert.equal(added.start, requestedIso, "The browse selection preserves the pickup date"); assert.equal(added.end, addDaysIso(requestedIso, 2), "The duration controls preserve the chosen third rental day"); assert.equal(added.days, 3, "The basket receives the updated billable duration"); assert.equal(added.total, 270, "The basket receives the discounted 3-day price");
  assert.equal(Object.hasOwn(added, "pickupTime"), false, "Browse does not invent or request a pickup time"); assert.equal(Object.hasOwn(added, "returnTime"), false, "Browse does not invent or request a return time");
  const browseQueries = await browser.evaluate("window.fixture.queryLog.map(query=>query.key)"); assert.equal(browseQueries.includes("availability.forTimeSlots"), false, "Browse checks date availability without making an exact-time query");
  await browser.evaluate("window.fixture.setCopyLimit(2)");
  await until("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()==='Add another to kit'", "The same listing can add another copy when stock covers both");
  await browser.evaluate("window.fixture.setAddMode('wait')");
  await click("document.querySelector('[data-testid=booking-add-to-kit]')", "Queue a second copy");
  await until("document.querySelector('[data-testid=booking-add-to-kit]')?.innerText.includes('Adding')", "The copy is waiting to update the basket");
  await browser.evaluate("window.fixture.setSelectedDates(" + JSON.stringify(addDaysIso(requestedIso,1)) + "," + JSON.stringify(addDaysIso(requestedIso,3)) + ")");
  await until("window.fixture.queryLog.some(entry=>entry.key==='availability.forCartLines'&&entry.args.items.at(-1)?.start===" + Date.parse(addDaysIso(requestedIso,1)+"T00:00:00Z") + ")", "The new dates are checked before the queued copy commits");
  await browser.evaluate("window.fixture.releaseAdd();window.fixture.setAddMode('normal')");
  await until("!document.querySelector('[data-testid=booking-add-to-kit]')?.innerText.includes('Adding')", "The queued copy settles");
  assert.equal(await browser.evaluate("window.fixture.getBasket().length"),1,"A superseded pickup cannot add a copy on the original dates");
  assert.equal(await browser.evaluate("!!document.querySelector('[role=alert]')"), false, "A superseded add does not show an error on the new dates");
  await browser.evaluate("window.fixture.setSelectedDates(" + JSON.stringify(requestedIso) + "," + JSON.stringify(addDaysIso(requestedIso,2)) + ")");
  await until("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()==='Add another to kit'", "The original dates can still add a copy deliberately");
  await click("document.querySelector('[data-testid=booking-add-to-kit]')", "Add a second available copy");
  await until("window.fixture.getBasket().length===2", "Both copies appear in the basket");
  assert.equal(await browser.evaluate("new Set(window.fixture.getBasket().map(item=>item.key)).size"),2,"Each physical copy has an independent basket line");
  await until("document.querySelector('[data-testid=booking-add-to-kit]').disabled&&document.body.innerText.includes('max already in your kit')", "Once stock is exhausted, the additional copy action is disabled");
  await browser.evaluate("window.fixture.setCopyLimit(0);window.fixture.removeLastCopy()");
  await click("document.querySelector('[data-testid=open-cart]')", "Open kit"); assert.equal(await browser.evaluate("!!document.querySelector('[data-checkout-item-times],input[type=time],[data-testid=rental-handover-time]')"), false, "Basket review remains date-only");
  await click("document.querySelector('[data-testid=open-checkout]')", "Checkout");
  await until("!!document.querySelector('[data-checkout-item-times] button[aria-controls]')", "Checkout time row appears");
  await browser.evaluate("window.fixture.timeSlotReadFails=true;window.fixture.timeSlotStockStale=true");
  await click("document.querySelector('[data-checkout-item-times] button[aria-controls]')", "Open checkout time controls");
  await until("document.querySelectorAll('[data-checkout-item-times] [role=combobox]').length===2", "Separate pickup and return selectors render at checkout");
  await until("document.querySelector('[data-checkout-item-times] [role=status]')?.innerText.includes('Couldn’t load pickup and return times')", "A time-slot read failure stays inside the item controls");
  await click("[...document.querySelectorAll('[data-checkout-item-times] button')].find(button=>button.textContent==='Retry times')","Retry the item's time slots");
  await until("!document.body.innerText.includes('Couldn’t load pickup and return times')&&window.fixture.queryLog.some(query=>query.key==='availability.forTimeSlots'&&query.args.readAttempt===1)", "Retry reloads the same rental dates");
  await until("document.body.innerText.includes('Check stock before choosing times')", "The item distinguishes stale stock from a failed read");
  await browser.evaluate(`(() => {
    window.fixture.pauseNextSlotRefresh=true;
    window.originalSlotTimeout=window.setTimeout;
    window.setTimeout=(fn,ms,...args)=>window.originalSlotTimeout(fn,ms===20000?140:ms,...args);
    [...document.querySelectorAll('[data-checkout-item-times] button')].find(button=>button.textContent==='Retry times').click();
  })()`);
  await until("!!window.fixture.finishSlotRefresh && [...document.querySelectorAll('[data-checkout-item-times] button')].some(button=>button.textContent==='Retry times'&&!button.disabled)","The stock refresh timeout restores the same retry");
  await browser.evaluate("window.setTimeout=window.originalSlotTimeout");
  await click("[...document.querySelectorAll('[data-checkout-item-times] button')].find(button=>button.textContent==='Retry times')","Refresh source stock for the affected item");
  await until("window.fixture.slotStockRefresh?.lineIndex===0&&!document.body.innerText.includes('Check stock before choosing times')", "Fresh stock restores the time selectors");
  await browser.evaluate("window.fixture.finishSlotRefresh()");
  assert.equal(await browser.evaluate("window.fixture.slotStockRefresh.items[0].start"),Date.parse(requestedIso+"T00:00:00Z"));
  await browser.evaluate("window.fixture.timeSlotReadFails=false");
  const checkout = await browser.evaluate("({timeSelectors:document.querySelectorAll('[data-checkout-item-times] [role=combobox]').length,timeQuery:window.fixture.queryLog.some(query=>query.key==='availability.forTimeSlots'),labels:[...document.querySelectorAll('[data-checkout-item-times] [role=combobox]')].map(item=>item.getAttribute('aria-labelledby'))})");
  assert.equal(checkout.timeSelectors, 2); assert.equal(checkout.timeQuery, true, "Exact-time availability is queried only after checkout renders the time controls");
  await click("document.querySelector('[data-testid=open-browse]')", "Return to listing");
  await browser.evaluate("window.fixture.clearBasket();window.fixture.setSelectedDates(" + JSON.stringify(requestedIso) + "," + JSON.stringify(addDaysIso(requestedIso,1)) + ");window.fixture.setMarketingOnly(true)");
  await until("document.querySelector('[data-testid=booking-add-to-kit]')?.disabled===false", "Marketing listing can be added as intent");
  for (const width of [320,1280]) {
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width===320});
    await until("document.querySelector('[data-testid=booking-duration-increase]')?.disabled===false && !!document.querySelector('[data-testid=booking-apply-third-day]')", "A browse-only listing can choose a third day without a stock verdict");
    const offer=await browser.evaluate("document.querySelector('[data-testid=booking-third-day-offer]').innerText");
    assert.match(offer,/save £30/i);assert.doesNotMatch(offer,/available|stock|check|can’t be extended/i,"An unchecked item cannot be advertised as available or unavailable");
    await captureDuration(`marketing-offer-${width}.png`,width,width===320);
  }
  await click("document.querySelector('[data-testid=booking-apply-third-day]')", "Choose a third browse-only day");
  await until("document.querySelector('[data-testid=booking-rental-total]')?.innerText.trim()==='£270'", "The three-day price is displayed without claiming availability");
  assert.equal(await browser.evaluate("document.querySelector('[data-testid=booking-add-to-kit]').innerText.trim()"), "Add to kit", "A marketing listing uses the ordinary add action; checkout later identifies that it cannot be booked");
  await click("document.querySelector('[data-testid=booking-add-to-kit]')", "Add marketing item");
  await until("window.fixture.getBasket().length===1&&window.fixture.getBasket()[0].marketingOnly", "The marketing request is added");
  assert.equal(await browser.evaluate("window.fixture.getBasket()[0].days"),3,"The request retains its selected three-day price");
  assert.equal(await browser.evaluate("window.fixture.events.some(event=>event.type==='unavailable_request')"), false, "automated browser traffic remains excluded from demand analytics");
  await click("document.querySelector('[data-testid=open-checkout]')", "Open checkout with the request");
  await until("document.querySelector('[data-checkout-item-times] [role=status]')?.innerText.includes('This item can’t be included in this booking')", "Checkout explains that the unavailable item cannot be included");
  assert.doesNotMatch(await browser.evaluate("document.querySelector('[data-checkout-item-times] [role=status]')?.innerText||''"), /marketing only|not available to book directly/i, "The checkout explanation uses renter-facing language, not internal listing labels");
  assert.equal(await browser.evaluate("!!document.querySelector('[data-checkout-item-times] [role=combobox]')"), false, "A non-rentable listing never presents checkout time fields");
  await click("document.querySelector('[data-testid=open-browse]')", "Return to the gear calendar");
  await browser.evaluate("window.fixture.setMarketingOnly(false);window.fixture.setCalendarQueryFailure(true)");
  await until("document.body.innerText.includes('Some dates need a stock check')&&!!document.querySelector('[data-testid=calendar-day]')", "A live query failure leaves the gear calendar visible with a retry");
  assert.doesNotMatch(await browser.evaluate("document.body.innerText"),/Injected calendar query failure/,"Hide transport diagnostics from renters");
  await browser.evaluate("window.fixture.calendarSubscriptions=[];document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'))");
  const previousRefreshes = await browser.evaluate("window.fixture.calendarRequests.length");
  await click("[...document.querySelectorAll('button')].find(button=>button.innerText.trim()==='Retry availability')", "Restart the failed calendar subscription");
  await until("window.fixture.calendarSubscriptions.includes(false)&&window.fixture.calendarSubscriptions.at(-1)===true", "Retry reopens the calendar subscription");
  assert.equal(await browser.evaluate("window.fixture.calendarRequests.length"),previousRefreshes,"A persistently failing subscription does not send shared stock refreshes");
  await browser.evaluate("window.fixture.setCalendarQueryFailure(false)");
  await until("!document.body.innerText.includes('Some dates need a stock check')&&!!document.querySelector('[data-testid=calendar-day]')", "A recovered subscription refreshes the same gear calendar");
  assert.equal(await browser.evaluate("window.fixture.calendarRequests.length"),previousRefreshes + 1,"Recovery initiates one fresh shared stock read");
  await browser.evaluate(`window.fixture.clearBasket();window.fixture.setSelectionStock('unavailable');window.fixture.setSelectedDates(${JSON.stringify(requestedIso)},${JSON.stringify(addDaysIso(requestedIso,1))})`);
  const alertInput=`document.querySelector('input[type=email]')`;
  const notifyButton=`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Notify me')`;
  const fillAlert=`(()=>{const input=${alertInput};Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'renter@example.invalid');input.dispatchEvent(new Event('input',{bubbles:true}));})()`;
  await until(`!!${alertInput}`,"A booked-out listing offers an email alert");
  await browser.evaluate(`${fillAlert};(${notifyButton}).click()`);
  await until(`window.fixture.waitlistCalls?.length===1&&document.body.innerText.includes("email you if it frees up for these dates.")`,"The original alert succeeds");
  await browser.evaluate(`window.fixture.setSelectedDates(${JSON.stringify(addDaysIso(requestedIso,3))},${JSON.stringify(addDaysIso(requestedIso,4))})`);
  await until(`!!${alertInput}&&!!(${notifyButton})`,"Changing dates returns to a new availability-alert form");
  await browser.evaluate(`window.fixture.stallWaitlist=true;window.alertTimer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>window.alertTimer(fn,ms===45000?150:ms,...args);${fillAlert};(${notifyButton}).click()`);
  await until(`typeof window.fixture.finishWaitlist==='function'&&document.body.innerText.includes('Couldn’t confirm the alert')`,"A silent availability alert exposes retry");
  await browser.cmd("Emulation.setDeviceMetricsOverride",{width:320,height:900,deviceScaleFactor:1,mobile:true});
  await browser.evaluate(`${alertInput}.closest('form').scrollIntoView({block:'center',behavior:'instant'})`);
  assert(await browser.evaluate(`document.documentElement.scrollWidth<=innerWidth&&(${notifyButton}).getBoundingClientRect().height>=44`));
  const alertFrame=await browser.cmd("Page.captureScreenshot",{format:"png"});
  fs.writeFileSync(path.join(visualOutput,"availability-alert-retry-320.png"),Buffer.from(alertFrame.data,"base64"));
  await browser.cmd("Emulation.setDeviceMetricsOverride",{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await browser.evaluate(`window.fixture.stallWaitlist=false;(${notifyButton}).click()`);
  await until(`window.fixture.waitlistCalls.length===3&&document.body.innerText.includes("email you if it frees up for these dates.")`,"Retry registers the exact new dates");
  const alertCalls=await browser.evaluate(`window.fixture.waitlistCalls`);
  assert.equal(alertCalls[1].start,Date.parse(addDaysIso(requestedIso,3)+"T00:00:00Z"));
  assert.deepEqual(alertCalls[1],alertCalls[2]);
  await browser.evaluate(`window.fixture.finishWaitlist();window.setTimeout=window.alertTimer;window.fixture.setSelectionStock('available')`);
  await browser.cmd("Emulation.setTimezoneOverride", {timezoneId:"Pacific/Auckland"});
  await browser.cmd("Page.addScriptToEvaluateOnNewDocument", {source:`
    const RealDate = Date, londonAfternoon = RealDate.parse('2030-06-30T16:00:00Z');
    window.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [londonAfternoon])); }
      static now() { return londonAfternoon; }
    };
  `});
  await browser.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?london-calendar"});
  await until("location.search.includes('london-calendar')&&!!document.querySelector('[data-testid=calendar-day]')", "The gear calendar loads for a customer in another time zone");
  assert.match(await browser.evaluate("document.querySelector('[data-testid=calendar-next-month]').parentElement.innerText"),/June 2030/,"The starting month follows London when Auckland has advanced to July");
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('[data-testid=calendar-day]')].find(item=>item.textContent.trim()==='30').disabled`),false,"An Auckland customer can still select today's available London pickup date");
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('[data-testid=calendar-day]')].find(item=>item.textContent.trim()==='29').disabled`),true,"The previous London date remains disabled");
  await browser.evaluate(`window.fixture.setSelectedDates('2030-07-14','2030-07-14');window.fixture.setCalendarMonth(2031,8)`);
  await until("document.querySelector('[data-testid=calendar-next-month]')?.parentElement.innerText.includes('August 2031')", "The calendar remains usable beyond the existing date's maximum rental span");
  await until(`window.fixture.calendarRequests.some(request=>request.monthStart===Date.UTC(2031,7,1)&&request.rangeStart===undefined)`, "The far-away month refreshes standalone availability");
  assert.equal(await browser.evaluate(`window.fixture.queryLog.some(entry=>entry.key==='availability.forCalendar'&&entry.args.monthStart===Date.UTC(2031,7,1)&&entry.args.rangeStart!==undefined)`),false,"No rejected range reaches the calendar query");
  await click("[...document.querySelectorAll('[data-testid=calendar-day]')].find(item=>item.textContent.trim()==='3')", "Select an August 2031 date");
  await until("document.querySelector('[data-testid=booking-rental-total]')?.innerText.trim()==='£100'&&!document.querySelector('[data-testid=booking-add-to-kit]').disabled", "Selecting beyond the duration limit starts a new one-day booking");
  await browser.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?strict-stock"});
  await until("location.search.includes('strict-stock')&&!!document.querySelector('[data-testid=calendar-day]')", "The strict calendar renders");
  const strictDays = await browser.evaluate(`[...document.querySelectorAll('[data-testid=calendar-day]')].filter(day=>['4','5','6'].includes(day.textContent.trim())).map(day=>({day:day.textContent.trim(),disabled:day.disabled,title:day.title}))`);
  assert.deepEqual(strictDays, [
    {day:"4",disabled:false,title:""},
    {day:"5",disabled:true,title:"Stock needs a fresh check"},
    {day:"6",disabled:true,title:"This range includes a day that needs a fresh stock check"},
  ], "The strict calendar refuses a range crossing unconfirmed stock while leaving a shorter range available");
  assert.deepEqual(errors, [], "The browse-to-checkout interaction has no browser exceptions");
  console.log(JSON.stringify({ result: "PASS", path: "date selection → live-checked duration adjustment → date-only basket → separate checkout time controls", requestedDate: requestedIso, checkoutTimeSelectors: checkout.timeSelectors, externalServices: false, visualChecks: visualOutput }));
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  browser?.close();
  if (chrome && chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill("SIGTERM"); await exited; }
  if (server) await new Promise(resolve => server.close(resolve));
  await fs.promises.rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
