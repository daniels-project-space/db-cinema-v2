const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

async function until(check, label, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      if (!/context.*destroyed|cannot find context|target navigated/i.test(error.message)) throw error;
    }
    await delay(150);
  }
  throw Error(label);
}

module.exports = async function localCheckoutDateBrowser({ root, workspace, endpoint, listingId, start, expectedTotal }) {
  assert.equal(new URL(endpoint).hostname, "127.0.0.1", "Browser integration accepts an isolated local backend only");
  const profile = path.join(workspace, "checkout-chrome");
  const scripts = fs.readFileSync(path.join(root, "scripts", "test-membership-browser.cjs"), "utf8");
  const connect = new Function("require", scripts.slice(0, scripts.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
  const chromeExe = process.env.DBC_CHROME_PATH || ["/usr/bin/google-chrome", "/opt/google/chrome/chrome"].find(file => fs.existsSync(file));
  assert(chromeExe, "Set DBC_CHROME_PATH to an installed Chromium browser");
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: root, detached: true,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_CONVEX_URL: endpoint, NEXT_PUBLIC_CONVEX_SITE_URL: "", NEXT_PUBLIC_GA_MEASUREMENT_ID: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOutput = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => { serverOutput = (serverOutput + chunk).slice(-6000); });
  const chrome = spawn(chromeExe, ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank"], {
    detached: true, stdio: "ignore",
  });
  const oldCdp = process.env.DBC_CDP_URL;
  let browser;
  try {
    const portFile = path.join(profile, "DevToolsActivePort");
    const base = await until(() => {
      if (server.exitCode !== null || chrome.exitCode !== null) throw Error(serverOutput);
      return serverOutput.includes("Ready") && serverOutput.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    }, "Local Next server did not start");
    for (const route of ["/cart", "/checkout"]) {
      const response = await fetch(base + route, { signal: AbortSignal.timeout(75_000) });
      assert.equal(response.status, 200, `Local Next could not serve ${route}: ${serverOutput}`);
      assert.match(await response.text(), /DB Cinema/i, `Expected DB Cinema HTML at ${route}`);
    }
    await until(() => fs.existsSync(portFile), "Chromium did not start");
    process.env.DBC_CDP_URL = "http://127.0.0.1:" + fs.readFileSync(portFile, "utf8").split("\n")[0];
    const origin = new URL(base).origin;
    const day = value => new Date(value).toISOString().slice(0, 10);
    const first = day(start);
    const end = day(start + 2 * 86_400_000);
    const basket = [{key: listingId + ":date-browser",listingId,slug:"synthetic-camera",title:"Synthetic camera",heroImage:null,start:first,end:first,days:1,perDay:50,total:50,deposit:800}];
    browser = await connect();
    await browser.cmd("Page.enable");
    await browser.cmd("Page.setBypassCSP", {enabled:true});
    await browser.cmd("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    await browser.cmd("Network.enable");
    await browser.cmd("Network.setBlockedURLs", {urls:["https://*", "http://*.convex.cloud/*"]});
    await browser.cmd("Page.addScriptToEvaluateOnNewDocument", {source:`
      if(location.origin===${JSON.stringify(origin)}&&location.pathname==='/cart'&&!sessionStorage.getItem('seeded')){
        localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify(basket))});
        sessionStorage.setItem('seeded','1');
      }`});
    await browser.cmd("Page.navigate", {url:base + "/cart"});
    await until(() => browser.evaluate(`document.querySelector('[data-cart-dates] > button')?.disabled===false`), "Real cart date editor did not become available", 75_000);
    await browser.evaluate(`document.querySelector('[data-cart-dates] > button').click()`);
    await until(() => browser.evaluate(`!!document.querySelector('input[type=date][aria-label^="Return date for"]')`), "Return date control did not open");
    await browser.evaluate(`(()=>{const input=document.querySelector('input[type=date][aria-label^="Return date for"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(end)});input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until(() => browser.evaluate(`document.querySelector('[data-cart-date-save]')?.disabled===false`), "Local stock did not qualify the new dates");
    await browser.evaluate(`document.querySelector('[data-cart-date-save]').click()`);
    await until(() => browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))?.[0]?.end===${JSON.stringify(end)}`), "Cart did not save the changed dates");
    await browser.cmd("Page.navigate", {url:base + "/checkout"});
    const formattedTotal = new Intl.NumberFormat("en-GB", {style:"currency",currency:"GBP"}).format(expectedTotal);
    await until(() => browser.evaluate(`document.querySelector('[data-testid=checkout-due]')?.textContent?.trim()===${JSON.stringify(formattedTotal)}`), "Checkout did not price the new three-day basket", 40_000);
    const formattedEnd = new Intl.DateTimeFormat("en-GB", {day:"numeric",month:"short",year:"numeric",timeZone:"Europe/London"}).format(new Date(end + "T12:00:00Z"));
    const checkout = await browser.evaluate(`({title:document.title,path:location.pathname,dates:document.querySelector('[data-testid=checkout-summary-item]')?.textContent,paid:!document.querySelector('[data-testid=checkout-pay-button]')?.disabled})`);
    assert.equal(checkout.path, "/checkout");
    assert.match(checkout.title, /DB Cinema/i);
    assert(checkout.dates?.includes(formattedEnd), "Checkout shows the edited return date " + formattedEnd);
    assert.equal(checkout.paid, false, "Without payment details or consent the payment button must stay disabled");
    console.log("PASS real browser and local Convex: changed cart dates carried into checkout with the authoritative three-day total of " + formattedTotal + ".");

    const photo = path.join(workspace, "checkout-fixture.png");
    fs.writeFileSync(photo, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=", "base64"));
    const contact = {
      "co-email": "renter@example.invalid",
      "co-name": "Synthetic Renter",
      "co-phone": "+442079460000",
      "co-billing-address": "1 Test Street, London SW1A 2AA",
      "co-billing-postcode": "SW1A 2AA",
    };
    async function openSchedule(lines) {
      await browser.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify(lines))});sessionStorage.clear()`);
      const previousDocument = await browser.evaluate("performance.timeOrigin");
      await browser.cmd("Page.reload");
      await until(() => browser.evaluate(`performance.timeOrigin!==${previousDocument}&&!!document.getElementById('co-checkout-photo')`), "Checkout Details did not reload");
      await browser.evaluate(`(()=>{for(const [id,value] of Object.entries(${JSON.stringify(contact)})){const field=document.getElementById(id);Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));}})()`);
      await browser.cmd("DOM.enable");
      const documentNode = await browser.cmd("DOM.getDocument");
      const upload = await browser.cmd("DOM.querySelector", {nodeId: documentNode.root.nodeId, selector:"#co-checkout-photo"});
      assert(upload.nodeId);
      await browser.cmd("DOM.setFileInputFiles", {nodeId: upload.nodeId, files:[photo]});
      const continueButton = 'document.querySelector(\'[data-testid="checkout-step-continue-01"]\')';
      await until(() => browser.evaluate(`${continueButton}?.disabled===false`), "Valid synthetic contact details did not unlock fulfilment");
      await browser.evaluate(`${continueButton}.click()`);
      await until(() => browser.evaluate(`document.querySelector('[data-testid="checkout-step-heading-02"]')?.getAttribute('aria-expanded')==='true'`), "Fulfilment did not open");
    }

    async function returnOptions(lineIndex) {
      const row = `document.querySelectorAll('[data-checkout-item-times]')[${lineIndex}]`;
      await until(() => browser.evaluate(`!!${row}?.querySelector(':scope > button[aria-expanded]')`), "Time row did not load");
      await browser.evaluate(`(()=>{const header=${row}.querySelector(':scope > button[aria-expanded]');if(header.getAttribute('aria-expanded')==='false')header.click()})()`);
      const picker = `${row}?.querySelectorAll('[role=combobox][aria-haspopup=listbox]')[1]`;
      await until(() => browser.evaluate(`${picker}?.disabled===false`), "Return time picker did not become available");
      await browser.evaluate(`${picker}.click()`);
      await until(() => browser.evaluate("!!document.querySelector('[role=listbox]')"), "Return choices did not open");
      return browser.evaluate(`Object.fromEntries([...document.querySelectorAll('[role=listbox] [role=option]')].map(option=>[option.textContent.trim(),option.getAttribute('aria-disabled')==='false']))`);
    }

    const sameDay = {...basket[0], pickupTime:"21:00"};
    const overnight = {...sameDay, key:listingId+":overnight", end, days:3,total:135};
    await openSchedule([sameDay, overnight]);
    assert.equal(await browser.evaluate("document.querySelector('[data-testid=checkout-shared-times]')?.checked"), true, "Mixed-date basket defaults to a shared schedule");
    const sharedReturns = await returnOptions(1);
    assert.equal(sharedReturns["22:00"], true, "Shared return still allows a time later than pickup");
    assert.notEqual(sharedReturns["21:00"], true, "Equal return is disabled even on the multi-day row of a shared basket");
    assert.notEqual(sharedReturns["09:00"], true, "Earlier return is disabled when any item shares a same-day schedule");
    await openSchedule([overnight]);
    const overnightReturns = await returnOptions(0);
    assert.equal(overnightReturns["09:00"], true, "A later-day morning return remains available after an evening pickup");
    console.log("PASS real browser and local Convex: shared same-day returns follow pickup, while an overnight rental can return in the morning.");
  } catch (error) {
    console.error(serverOutput);
    if (browser) console.error(await browser.evaluate("document.body.innerText.slice(-2200)").catch(() => ""));
    throw error;
  } finally {
    browser?.close();
    if (oldCdp === undefined) delete process.env.DBC_CDP_URL;
    else process.env.DBC_CDP_URL = oldCdp;
    for (const child of [chrome, server]) if (child.pid) {
      try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    }
  }
};
