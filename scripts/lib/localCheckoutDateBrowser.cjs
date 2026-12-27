const { launchHeadlessChrome } = require("./headlessChrome.cjs");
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

async function checkLayout(browser, { origin, name, anchor, controls, label, widths }) {
  const screenshotDirectory = process.env.DBC_CHECKOUT_SCREENSHOT_DIR;
  for (const width of widths) {
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
    const layout = await browser.evaluate(`(async () => {
      await document.fonts.ready;
      // Responsive measurements must follow finite UI transitions. The
      // storefront also contains infinite animations, such as the marquee.
      const transitions = document.getAnimations().filter(animation =>
        animation.playState === "running" && Number.isFinite(animation.effect?.getTiming().iterations));
      await Promise.race([
        Promise.all(transitions.map(animation => animation.finished.catch(() => {}))),
        new Promise(resolve => setTimeout(resolve, 1500)),
      ]);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const label = document.querySelector(${JSON.stringify(label)});
      const heading = document.querySelector(${JSON.stringify(anchor)});
      const amount = document.querySelector('[data-testid="checkout-due"]');
      const cookies = document.getElementById("cookie-consent-title");
      const checkoutContent = amount?.closest("main");
      const checkoutHeader = document.querySelector('[data-testid="checkout-site-header"]');
      const brandRow = checkoutHeader?.querySelector('[data-testid="checkout-brand"]')?.parentElement;
      const header = [checkoutHeader, brandRow].find(element => element?.getClientRects().length && getComputedStyle(element).position === "sticky");
      const headerStyle = header && getComputedStyle(header);
      const selectors = ${JSON.stringify(controls)};
      const bounds = Object.fromEntries(selectors.map(selector => {
        const element = document.querySelector(selector);
        const rect = element?.getBoundingClientRect();
        return [selector, rect ? { left: rect.left, right: rect.right, width: rect.width } : null];
      }));
      return {
        location: location.origin + location.pathname,
        width: innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        overflowElements: document.documentElement.scrollWidth > innerWidth ? Array.from(document.querySelectorAll('body *')).map(element => {
          const rect = element.getBoundingClientRect();
          return { tag: element.tagName, className: typeof element.className === 'string' ? element.className.slice(0, 130) : '', testId: element.getAttribute('data-testid'), left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) };
        }).filter(rect => rect.right > innerWidth + 1 && rect.width > 0).sort((a, b) => b.right - a.right).slice(0, 12) : [],
        bounds,
        labelFont: label && getComputedStyle(label).fontFamily,
        headingFont: heading && getComputedStyle(heading).fontFamily,
        amountFont: amount && getComputedStyle(amount).fontFamily,
        amountNumerals: amount && getComputedStyle(amount).fontVariantNumeric,
        cookiePanelFollowsCheckout: cookies && checkoutContent && cookies.getBoundingClientRect().top >= checkoutContent.getBoundingClientRect().bottom,
        headerBackground: headerStyle?.backgroundColor,
        headerTop: headerStyle?.top,
        fonts: Array.from(document.fonts).filter(face => face.status === "loaded").map(face => face.family),
      };
    })()`);
    const description = `${name} at ${width}px`;
    assert.equal(layout.location, origin + "/checkout", description);
    assert.equal(layout.width, width, description);
    assert(layout.scrollWidth <= width, `${description} page overflows: ${layout.scrollWidth}px; elements: ${JSON.stringify(layout.overflowElements)}`);
    for (const [selector, rect] of Object.entries(layout.bounds)) {
      assert(rect && rect.width > 0 && rect.left >= -1 && rect.right <= width + 1,
        `${description} has an offscreen control ${selector}: ${JSON.stringify(rect)}`);
    }
    assert.match(layout.labelFont ?? "", /\bInter\b/, description);
    assert.match(layout.headingFont ?? "", width >= 1120 ? /Instrument Serif/ : /\bInter\b/, description);
    assert.match(layout.amountFont ?? "", /\bInter\b/, description);
    assert.match(layout.amountNumerals ?? "", /\btabular-nums\b/, `${description} keeps the total aligned with tabular figures`);
    assert(layout.fonts.includes("Inter"), `${description} is missing the actual Inter font face`);
    assert.equal(layout.cookiePanelFollowsCheckout, true, `${description} puts the cookie choices below the checkout form`);
    assert.equal(layout.headerBackground, "rgb(6, 6, 8)", `${description} keeps the sticky header opaque`);
    assert.equal(layout.headerTop, "0px", `${description} keeps the sticky header at the top`);
    if (screenshotDirectory && (width === 320 || width === 1440)) {
      await browser.evaluate(`(() => {
        const heading = document.querySelector(${JSON.stringify(anchor)});
        scrollTo({top:scrollY + heading.getBoundingClientRect().top - 90,behavior:"instant"});
      })()`);
      const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.mkdirSync(screenshotDirectory, { recursive: true });
      fs.writeFileSync(path.join(screenshotDirectory, `${name}-${width}.png`), Buffer.from(screenshot.data, "base64"));
    }
  }
}

module.exports = async function localCheckoutDateBrowser({ root, workspace, endpoint, site, prepareBrowser, setPaymentReady, signedIn, listingId, start, expectedTotal }) {
  for (const url of [endpoint, site]) {
    assert.equal(new URL(url).hostname, "127.0.0.1", "Browser integration accepts isolated local backend URLs only");
  }
  const profile = path.join(workspace, "checkout-chrome");
  const scripts = fs.readFileSync(path.join(root, "scripts", "test-membership-browser.cjs"), "utf8");
  const connect = new Function("require", scripts.slice(0, scripts.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
  const chromeExe = process.env.DBC_CHROME_PATH || ["/opt/google/chrome/chrome", "/usr/bin/google-chrome"].find(file => fs.existsSync(file));
  assert(chromeExe, "Set DBC_CHROME_PATH to an installed Chromium browser");
  const providerName = process.env.DBC_TEST_ADDRESS_PROVIDER || "openstreetmap";
  assert(["os", "addressconnect", "openstreetmap"].includes(providerName), "Choose os, addressconnect or openstreetmap for the isolated address fixture");
  const useAddressConnect = providerName === "addressconnect";
  const useOpenStreetMap = providerName === "openstreetmap";
  const addressFallback = process.env.DBC_TEST_ADDRESS_FALLBACK || "";
  assert(["", "quota", "missing"].includes(addressFallback), "Choose quota or missing for the optional lookup fixture");
  assert(addressFallback !== "quota" || useAddressConnect, "The quota fixture uses AddressConnect");
  const placesFixture = path.join(workspace, "address-provider-fixture.cjs");
  const syntheticAddress = "2 FIXTURE ROAD, LONDON, SW1A 2AA";
  const provider = useAddressConnect ? {
    origin: "https://api.addressconnect.co.uk",
    path: "/v1/postcode/",
    header: "X-API-Key",
    env: "DBC_ADDRESSCONNECT_API_KEY",
    results: [
      { label: syntheticAddress, postcode: "SW1A 2AA", building_number: "2", thoroughfare: "FIXTURE ROAD" },
      { label: "9 FIXTURE STREET, LONDON, W1A 1AA", postcode: "W1A 1AA", building_number: "9", thoroughfare: "FIXTURE STREET" },
      { label: "FIXTURE ROAD, LONDON, SW1A 2AA", postcode: "SW1A 2AA", thoroughfare: "FIXTURE ROAD" },
    ],
  } : {
    origin: "https://api.os.uk",
    path: "/search/places/v1/postcode",
    header: "key",
    env: "DBC_OS_PLACES_API_KEY",
    results: [
      { DPA: { ADDRESS: syntheticAddress, POSTCODE: "SW1A 2AA" } },
      { DPA: { ADDRESS: "9 FIXTURE STREET, LONDON, W1A 1AA", POSTCODE: "W1A 1AA" } },
    ],
  };
  fs.writeFileSync(placesFixture, `
const provider = ${JSON.stringify(provider)};
const useAddressConnect = ${JSON.stringify(useAddressConnect)};
const useOpenStreetMap = ${JSON.stringify(useOpenStreetMap)};
const addressFallback = ${JSON.stringify(addressFallback)};
const fileIO = require("node:fs/promises");
const localRead = fileIO.readFile;
const fixtureShard = ${JSON.stringify(path.join(root, "public", "data", "checkout-addresses", "sw1a.json"))};
fileIO.readFile = async (file, ...args) => {
  if (file !== fixtureShard) return localRead(file, ...args);
  if (addressFallback) throw Object.assign(new Error("No mapped premises in test"), { code: "ENOENT" });
  if (useOpenStreetMap) return ${JSON.stringify(JSON.stringify({ SW1A2AA: [syntheticAddress] }))};
  return localRead(file, ...args);
};
require("node:module").syncBuiltinESMExports();
const localFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]")
    return localFetch(input, init);
  const validPath = useAddressConnect ? url.pathname.startsWith(provider.path) : url.pathname === provider.path;
  if (url.origin !== provider.origin || !validPath)
    throw new Error("Unstubbed provider request in isolated checkout");
  if (new Headers(init?.headers).get(provider.header) !== "local-address-fixture")
    throw new Error("Unexpected address lookup credential");
  const expectedPostcode = useAddressConnect ? url.pathname === provider.path + "SW1A2AA" : url.searchParams.get("postcode") === "SW1A 2AA";
  if (!expectedPostcode) return new Response(null, { status: 404 });
  if (addressFallback === "quota") {
    console.log("CHECKOUT ADDRESS FIXTURE: upstream quota exceeded");
    return Response.json({ code: "QUOTA_EXCEEDED" }, { status: 429, headers: { "Retry-After": "3600" } });
  }
  return Response.json(useAddressConnect
    ? { postcode: "SW1A2AA", results: provider.results, count: provider.results.length, total: provider.results.length }
    : { results: provider.results });
};
`);
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_CONVEX_URL: endpoint, NEXT_PUBLIC_CONVEX_SITE_URL: site, NEXT_PUBLIC_GA_MEASUREMENT_ID: "",
    ...(addressFallback === "missing" || useOpenStreetMap ? {} : { [provider.env]: "local-address-fixture" }),
    NODE_OPTIONS: `--require=${placesFixture}`,
  };
  const nextCli = "node_modules/next/dist/bin/next";
  await new Promise((resolve, reject) => {
    const build = spawn(process.execPath, [nextCli, "build", "--webpack"], { cwd: root, env, stdio: "inherit" });
    build.once("error", reject);
    build.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(Error(`Isolated production checkout build failed (${signal ?? code})`));
    });
  });
  const server = spawn(process.execPath, [nextCli, "start", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: root, detached: true, env, stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOutput = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => { serverOutput = (serverOutput + chunk).slice(-6000); });
  // Keep the browser independent of the preceding sudo-run fixture on CI.
  const chromeHome = path.join(workspace, "checkout-chrome-home");
  fs.mkdirSync(chromeHome, { recursive: true, mode: 0o700 });
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: chromeExe, extraFlags: ["--disable-breakpad"], env: { ...process.env, HOME: chromeHome, XDG_CONFIG_HOME: chromeHome, XDG_CACHE_HOME: chromeHome } })).chrome;
  let chromeOutput = "";
  let chromeError;
  chrome.stderr.on("data", chunk => { chromeOutput = (chromeOutput + chunk).slice(-6000); });
  chrome.on("error", error => { chromeError = error; });
  function assertChromeRunning() {
    if (chromeError || chrome.exitCode !== null || chrome.signalCode !== null)
      throw Error(`Chromium exited before checkout connected (${chromeError ?? chrome.signalCode ?? chrome.exitCode}).\n${chromeOutput}`);
  }
  const oldCdp = process.env.DBC_CDP_URL;
  const browserErrors = [];
  let browser;
  try {
    const portFile = path.join(profile, "DevToolsActivePort");
    const base = await until(() => {
      assertChromeRunning();
      if (server.exitCode !== null) throw Error(serverOutput);
      return serverOutput.includes("Ready") && serverOutput.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    }, "Local Next server did not start");
    for (const route of ["/cart", "/checkout"]) {
      const response = await fetch(base + route, { signal: AbortSignal.timeout(180_000) });
      assert.equal(response.status, 200, `Local Next could not serve ${route}: ${serverOutput}`);
      assert.match(await response.text(), /DB Cinema/i, `Expected DB Cinema HTML at ${route}`);
    }
    await until(() => {
      assertChromeRunning();
      return fs.existsSync(portFile);
    }, "Chromium did not create its DevTools listener");
    process.env.DBC_CDP_URL = "http://127.0.0.1:" + global.__dbcLaunch0.port;
    const origin = new URL(base).origin;
    await prepareBrowser(origin);
    const day = value => new Date(value).toISOString().slice(0, 10);
    const first = day(start);
    const end = day(start + 2 * 86_400_000);
    const basket = [{key: listingId + ":date-browser",listingId,slug:"synthetic-camera",title:"Synthetic camera",heroImage:null,start:first,end:first,days:1,perDay:50,total:50,deposit:800}];
    browser = await connect();
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    let duplicateKeyWarnings = 0;
    browser.on(event => {
      if (event.method === "Runtime.exceptionThrown" && browserErrors.length < 10) {
        const { url, lineNumber, columnNumber, text, exception } = event.params.exceptionDetails;
        browserErrors.push({ url, lineNumber, columnNumber, error: exception?.description ?? text });
      }
      if (event.method === "Runtime.consoleAPICalled" && event.params.args.some(
        arg => typeof arg.value === "string" && arg.value.includes("Encountered two children with the same key"),
      )) duplicateKeyWarnings += 1;
    });
    await browser.cmd("Page.setBypassCSP", {enabled:true});
    await browser.cmd("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    await browser.cmd("Network.enable");
    await browser.cmd("Network.setBlockedURLs", {urls:["https://*", "http://*.convex.cloud/*"]});
    await browser.cmd("Page.navigate", {url:base + "/cart"});
    await until(() => browser.evaluate(`location.origin === ${JSON.stringify(origin)} && location.pathname === "/cart" && document.readyState === "complete"`), "Cart did not load at the fixture origin");
    const storedBasket = JSON.stringify(basket);
    await browser.evaluate(`localStorage.setItem("dbc_cart_v1", ${JSON.stringify(storedBasket)})`);
    assert.equal(await browser.evaluate(`localStorage.getItem("dbc_cart_v1")`), storedBasket);
    await browser.cmd("Page.reload");
    await until(() => browser.evaluate(`document.querySelector('[data-cart-dates] > button')?.disabled===false`), "Real cart date editor did not become available", 75_000);
    await until(() => browser.evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-labelledby="cookie-consent-title"]');
      return dialog && getComputedStyle(dialog.parentElement).position === "fixed";
    })()`), "The cart should retain its existing cookie prompt");
    await browser.evaluate(`document.querySelector('[data-cart-dates] > button').click()`);
    await until(() => browser.evaluate(`!!document.querySelector('input[type=date][aria-label^="Return date for"]')`), "Return date control did not open");
    await browser.evaluate(`(()=>{const input=document.querySelector('input[type=date][aria-label^="Return date for"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(end)});input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await until(() => browser.evaluate(`document.querySelector('[data-cart-date-save]')?.disabled===false`), "Local stock did not qualify the new dates");
    await browser.evaluate(`document.querySelector('[data-cart-date-save]').click()`);
    await until(() => browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))?.[0]?.end===${JSON.stringify(end)}`), "Cart did not save the changed dates");
    await browser.cmd("Page.navigate", {url:base + "/checkout"});
    const formattedTotal = new Intl.NumberFormat("en-GB", {style:"currency",currency:"GBP"}).format(expectedTotal);
    await until(() => browser.evaluate(`document.querySelector('[data-testid=checkout-due]')?.textContent?.trim()===${JSON.stringify(formattedTotal)}`), "Checkout did not price the new three-day basket", 40_000);
    // Server and browser ICU versions can use different spacing around the range dash.
    const normalizeDateRange = value => value.replace(/\s*([–—-])\s*/gu, "$1").replace(/\s+/gu, " ").trim();
    const formattedDates = normalizeDateRange(new Intl.DateTimeFormat("en-GB", {day:"numeric",month:"short",year:"numeric",timeZone:"Europe/London"}).formatRange(new Date(first + "T12:00:00Z"), new Date(end + "T12:00:00Z")));
    const readDates = `(() => {
      const item = document.querySelector('[data-testid=checkout-summary-item]');
      const dates = document.querySelector('[data-testid=checkout-summary-dates]');
      return item ? (dates?.textContent ?? item.textContent) : null;
    })()`;
    await until(() => browser.evaluate(`(() => {
      const dates = ${readDates};
      return typeof dates === 'string' && dates.replace(/\\s*([–—-])\\s*/gu, '$1').replace(/\\s+/gu, ' ').trim().includes(${JSON.stringify(formattedDates)});
    })()`), "Checkout did not display the edited rental date range " + formattedDates);
    const checkout = await browser.evaluate(`({title:document.title,path:location.pathname,dates:${readDates},paid:!document.querySelector('[data-testid=checkout-pay-button]')?.disabled})`);
    assert.equal(checkout.path, "/checkout");
    assert.match(checkout.title, /DB Cinema/i);
    assert(checkout.dates && normalizeDateRange(checkout.dates).includes(formattedDates), "Checkout shows the edited rental date range " + formattedDates);
    assert.equal(checkout.paid, false, "Without payment details or consent the payment button must stay disabled");
    console.log("PASS real browser and local Convex: changed cart dates carried into checkout with the authoritative three-day total of " + formattedTotal + ".");
    const checkoutGaffer = '[data-testid="checkout-gaffer-help"]';
    const floatingGaffer = 'button[aria-label="Contact us — chat with Gaffer"]';
    for (const width of [320, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      const help = await browser.evaluate(`(() => {
        const inline = document.querySelector(${JSON.stringify(checkoutGaffer)});
        const floating = document.querySelector(${JSON.stringify(floatingGaffer)});
        return { inlineHeight: inline?.getBoundingClientRect().height, floatingVisible: !!floating?.getClientRects().length };
      })()`);
      if (width === 320) {
        assert(help.inlineHeight >= 44 && !help.floatingVisible, "Phone checkout uses the inline help target without a floating launcher");
        assert(await browser.evaluate(`(() => {
          const button = document.querySelector(${JSON.stringify(checkoutGaffer)});
          button.focus();
          if (document.activeElement !== button) return false;
          button.click();
          return true;
        })()`), "The inline control can receive keyboard focus");
        await until(() => browser.evaluate(`!!document.querySelector('[role="dialog"][aria-label="Chat with Gaffer"]')`), "The inline control did not open Gaffer chat");
        await until(() => browser.evaluate(`document.activeElement?.getAttribute("aria-label") === "Close chat"`), "Keyboard focus did not move into Gaffer chat");
        await browser.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))`);
        await until(() => browser.evaluate(`!document.querySelector('[role="dialog"][aria-label="Chat with Gaffer"]') && document.activeElement?.matches(${JSON.stringify(checkoutGaffer)})`), "Escape did not close Gaffer chat and restore focus");
      } else {
        assert(help.inlineHeight >= 44 && !help.floatingVisible, "Desktop checkout uses the inline help target without covering checkout controls");
      }
    }
    console.log("PASS real checkout: inline help stays in flow on phone and desktop, opens Gaffer and restores focus on Escape.");
    const widths = [320, 390, 768, 1024, 1440];
    await checkLayout(browser, {
      origin, name: "checkout-details", widths, anchor: '[data-testid="checkout-step-heading-01"]', label: 'label[for="co-email"]',
      controls: ["#co-email", "#co-billing-address", "#co-billing-postcode", '[data-testid="checkout-summary"]'],
    });

    const photo = path.join(workspace, "checkout-fixture.png");
    fs.writeFileSync(photo, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=", "base64"));
    const contact = {
      "co-email": "renter@example.invalid",
      "co-name": "Synthetic Renter",
      "co-phone": "+442079460000",
      "co-billing-address": "1 Test Street, London SW1A 2AA",
      "co-billing-postcode": "SW1A 2AA",
    };
    async function fillFields(fields) {
      await until(() => browser.evaluate(`Object.keys(${JSON.stringify(fields)}).every(id => !!document.getElementById(id))`),
        `Checkout fields did not render: ${Object.keys(fields).join(", ")}`);
      await browser.evaluate(`(() => {
        for (const [id, value] of Object.entries(${JSON.stringify(fields)})) {
          const field = document.getElementById(id);
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value);
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
      })()`);
    }

    async function openSchedule(lines, account) {
      await browser.evaluate(`(() => {
        localStorage.setItem('dbc_cart_v1', ${JSON.stringify(JSON.stringify(lines))});
        ${account ? `localStorage.setItem('dbc_acct', ${JSON.stringify(account.token)});` : ""}
        sessionStorage.clear();
      })()`);
      const previousDocument = await browser.evaluate("performance.timeOrigin");
      await browser.cmd("Page.reload");
      await until(() => browser.evaluate(`performance.timeOrigin!==${previousDocument}&&!!document.getElementById('co-checkout-photo')`), "Checkout Details did not reload");
      if (account) {
        const profile = {
          "co-email": account.email,
          "co-name": account.name,
          "co-phone": account.phone,
          "co-billing-address": account.address,
        };
        await until(() => browser.evaluate(`Object.entries(${JSON.stringify(profile)}).every(([id,value]) => document.getElementById(id)?.value === value)`),
          "Checkout did not prefill the authenticated profile");
      } else {
        await fillFields(contact);
      }
      await browser.cmd("DOM.enable");
      const documentNode = await browser.cmd("DOM.getDocument");
      const upload = await browser.cmd("DOM.querySelector", {nodeId: documentNode.root.nodeId, selector:"#co-checkout-photo"});
      assert(upload.nodeId);
      await browser.cmd("DOM.setFileInputFiles", {nodeId: upload.nodeId, files:[photo]});
      const continueButton = 'document.querySelector(\'[data-testid="checkout-step-continue-01"]\')';
      await until(() => browser.evaluate(`${continueButton}?.disabled===false`), "Valid synthetic contact details did not unlock fulfilment");
      if (!account) {
        await fillFields({ "co-billing-postcode": "" });
        await until(() => browser.evaluate(`${continueButton}.disabled`), "Clearing the required billing postcode must block progression");
        await fillFields({ "co-billing-postcode": "W1A 1AA" });
        await until(() => browser.evaluate(`${continueButton}.disabled && document.querySelector('#co-billing-postcode[aria-invalid=true]')?.getAttribute('aria-describedby') === 'co-billing-postcode-error'`),
          "A conflicting billing postcode must block progression and expose its error");
        await fillFields({ "co-billing-postcode": "sw1a2aa" });
        await until(() => browser.evaluate(`${continueButton}.disabled === false`), "Equivalent UK postcode formatting should allow checkout");
        await fillFields({ "co-billing-postcode": contact["co-billing-postcode"] });
      }
      await browser.evaluate(`${continueButton}.click()`);
      await until(() => browser.evaluate(`document.querySelector('[data-testid="checkout-step-heading-02"]')?.closest('section').hidden===false`), "Fulfilment did not open");
    }

    async function checkSignedCheckout(signature, label, checkPaymentLayout) {
      const continueButton = 'document.querySelector(\'[data-testid="checkout-step-continue-02"]\')';
      const terms = 'document.querySelector(\'[data-testid="rental-agreement-checkbox"]\')';
      const pay = 'document.querySelector(\'[data-testid="checkout-pay-button"]\')';
      await until(() => browser.evaluate(`${continueButton}?.disabled === false`), `${label} fulfilment did not unlock agreements`);
      await browser.evaluate(`${continueButton}.click()`);
      await until(() => browser.evaluate(`document.querySelector('[data-testid="checkout-step-heading-03"]')?.closest('section').hidden === false && ${terms}?.disabled === false`), `${label} did not receive signable terms`);
      await browser.evaluate(`${terms}.click()`);
      await browser.evaluate(`(()=>{const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(lt&&!lt.checked&&!lt.disabled)lt.click()})()`);
      assert.equal(await browser.evaluate(`${pay}.disabled`), true, `${label} cannot pay with unsigned terms`);
      await fillFields({ "co-sig": signature });
      await until(() => browser.evaluate(`${pay}?.disabled === false`), `${label} did not qualify for payment submission`);
      assert.equal(await browser.evaluate(`${terms}.checked`), true, `${label} must keep the original agreement acceptance after typing a signature`);
      const stepBack = await browser.evaluate(`(() => {
        const back = ['checkout-step-back-03', 'checkout-summary-back-03']
          .map(id => document.querySelector('[data-testid="' + id + '"]'))
          .find(button => button?.getClientRects().length);
        back?.click();
        return !!back;
      })()`);
      assert(stepBack, `${label} must have a visible way to return to fulfilment`);
      await until(() => browser.evaluate(`${continueButton}?.getClientRects().length > 0 && !${continueButton}.disabled`), `${label} fulfilment did not reopen`);
      await browser.evaluate(`${continueButton}.click()`);
      await until(() => browser.evaluate(`${terms}.checked && document.getElementById('co-sig')?.value === ${JSON.stringify(signature)} && ${pay}.disabled === false`),
        `${label} lost consent or the signature after revisiting unchanged fulfilment`);
      if (checkPaymentLayout) {
        await browser.cmd("Page.bringToFront");
        await browser.cmd("Emulation.setTouchEmulationEnabled", { enabled: true });
        const point = await checkPaymentLayout();
        await browser.evaluate(`(() => {
          window.checkoutInputEvents = [];
          for (const type of ["pointerdown", "pointerup", "touchstart", "touchend", "click"]) {
            document.addEventListener(type, event => {
              const testId = event.target.closest("[data-testid]")?.dataset.testid;
              window.checkoutInputEvents.push({ type, isTrusted: event.isTrusted, testId });
              if (type === "click" && testId === "checkout-pay-button") {
                event.preventDefault();
                event.stopImmediatePropagation();
              }
            }, { capture: true, once: true });
          }
        })()`);
        await browser.cmd("Input.synthesizeTapGesture", { ...point, gestureSourceType: "touch", duration: 75 });
        await delay(350);
        const events = await browser.evaluate("window.checkoutInputEvents");
        const reachedPayment = type => events.some(event => event.type === type && event.isTrusted && event.testId === "checkout-pay-button");
        assert(reachedPayment("touchstart") && reachedPayment("touchend"),
          `Native touch must reach the payment control at ${JSON.stringify(point)}. Events: ${JSON.stringify(events)}`);
        if (!reachedPayment("click")) {
          // Headless Chromium can emit trusted touch events without the compatibility click.
          await browser.cmd("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
          await browser.cmd("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
          await until(() => browser.evaluate(`window.checkoutInputEvents.some(event => event.type === "click" && event.isTrusted && event.testId === "checkout-pay-button")`),
            "The native input fallback did not activate payment", 4_000);
        }
      }
      // The isolated browser uses synthetic credentials for readiness only.
      // The transport test exercises checkout:start directly and fails closed before any provider call.
      await setPaymentReady(false);
      await until(() => browser.evaluate(`${pay}?.disabled && document.querySelector('#checkout-payment-unavailable')?.getClientRects().length`),
        `${label} must disable payment and explain an unavailable provider`);
      assert.equal(await browser.evaluate(`${terms}.checked && document.getElementById('co-sig')?.value === ${JSON.stringify(signature)}`), true,
        `${label} must preserve the signed quote when the provider is unavailable`);
      await setPaymentReady(true);
      await until(() => browser.evaluate(`${pay}?.disabled === false`), `${label} must allow payment when provider readiness returns`);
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

    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await openSchedule([{ ...overnight, returnTime: "09:00" }]);
    await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
    await until(() => browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-postcode-source"] strong')?.textContent === "SW1A 2AA"`),
      "Delivery did not inherit the postcode from Details");
    await browser.evaluate(`document.getElementById("co-change-delivery-postcode").click()`);
    await fillFields({ "co-delivery-postcode": "S" });
    await until(() => browser.evaluate(`document.getElementById('co-delivery-postcode')?.value === "S" && !document.getElementById('co-delivery-address-choice')`),
      "An incomplete postcode should clear any inherited address matches");
    assert.equal(await browser.evaluate(`!!document.getElementById('co-delivery-address-choice')`), false, "An incomplete postcode should not return address matches");
    await fillFields({ "co-delivery-postcode": "sw1a2aa" });
    if (addressFallback) {
      if (addressFallback === "quota") {
        await until(() => browser.evaluate(`document.body.innerText.includes('Address lookup is unavailable. Enter your address below.')`),
          "An exhausted AddressConnect quota must present manual entry guidance");
        assert(serverOutput.includes("CHECKOUT ADDRESS FIXTURE: upstream quota exceeded"),
          "Verify that the configured provider returned its quota error");
      } else {
        await until(() => browser.evaluate(`document.body.innerText.includes('No matching addresses found. Enter yours below.')`),
          "A postcode absent from the bundled data must present manual entry guidance");
      }
      assert.equal(await browser.evaluate(`!!document.getElementById('co-delivery-address-choice')`), false,
        "An unavailable optional provider must never offer an address selector");
      const manualAddress = "Flat 4, 12 Fixture Road, London";
      await fillFields({ "co-delivery-address": manualAddress });
      await until(() => browser.evaluate(`document.getElementById('co-delivery-address-help')?.dataset.addressMatched === 'true' &&
        document.querySelector('[data-testid="checkout-delivery-terms"]')?.disabled === false`),
        "A manually entered flat must bind to the real delivery quote without a provider selection");
      assert.equal(await browser.evaluate(`document.getElementById('co-delivery-address').value`), manualAddress);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`), true,
        "The manual address cannot bypass consent");
      await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').click()`);
      await checkSignedCheckout(contact["co-name"], "Guest manual delivery");
      console.log(`PASS real browser and local Convex: guest manual delivery with lookup ${addressFallback} reached the payment preflight without a selected suggestion.`);
    } else {
      await until(() => browser.evaluate(`!!document.getElementById('co-delivery-address-choice')`), "Typing the full postcode did not automatically show exact address matches");
      const addresses = await browser.evaluate(`Array.from(document.getElementById('co-delivery-address-choice').options).map(option => option.value).filter(Boolean)`);
      assert.deepEqual(addresses, [syntheticAddress], "The delivery route only accepts premises on the requested postcode");
      const attribution = await browser.evaluate(`(() => {
        const link = document.querySelector('a[href="https://addressconnect.co.uk/"]');
        return {
          os: document.body.innerText.includes('Contains OS data'),
          addressConnect: !!(link?.textContent === 'AddressConnect' && link.parentElement.textContent.includes('Address suggestions by AddressConnect.')),
          openStreetMap: !!document.querySelector('a[href="https://www.openstreetmap.org/copyright"]') &&
            !!document.querySelector('a[href="/data/checkout-addresses/README.txt"]'),
        };
      })()`);
      assert.deepEqual(attribution, { os: !useAddressConnect && !useOpenStreetMap, addressConnect: useAddressConnect, openStreetMap: useOpenStreetMap }, "The address selector credits the source used for the results");
      for (const fragment of ["A, SW1A 2AA", "London"]) {
        await fillFields({ "co-delivery-address": fragment });
        await until(() => browser.evaluate(`document.getElementById('co-delivery-address')?.getAttribute('aria-invalid') === 'true' && document.querySelector('[data-testid="checkout-delivery-terms"]')?.disabled`),
          "An incomplete delivery address must keep terms disabled");
      }
      await fillFields({ "co-delivery-address": "1 A St" });
      await until(() => browser.evaluate(`document.getElementById('co-delivery-address')?.getAttribute('aria-invalid') === 'false' && document.querySelector('[data-testid="checkout-delivery-terms"]')?.disabled === false`),
        "A short numbered street should accept the selected postcode");
      await browser.evaluate(`(()=>{const selector=document.getElementById('co-delivery-address-choice');selector.value=${JSON.stringify(syntheticAddress)};selector.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await until(() => browser.evaluate(`document.getElementById('co-delivery-address')?.value===${JSON.stringify(syntheticAddress)} && document.getElementById('co-delivery-address-help')?.dataset.addressMatched === 'true' && document.querySelector('[data-testid="checkout-delivery-terms"]')?.disabled===false`), "The selected address did not bind to the delivery quote and terms");
      await browser.evaluate(`(() => {
        window.checkoutAddressList = document.getElementById('co-delivery-address-choice');
        document.querySelector('[data-testid="delivery-legs-one_way"]').click();
      })()`);
      await until(() => browser.evaluate(`(()=>{
        const quote=document.querySelector('[data-testid="checkout-delivery-quote"]');
        const option=document.querySelector('[data-testid="delivery-legs-one_way"]');
        return quote?.dataset.legs==='one_way'&&quote?.dataset.postcode==='SW1A2AA'&&
          option?.getAttribute('aria-pressed')==='true'&&option.querySelector('strong')?.textContent.trim()==='£16.00';
      })()`), "The current postcode quote and £16 one-way fare did not refresh");
      assert.equal(await browser.evaluate(`document.getElementById('co-delivery-address-choice') === window.checkoutAddressList &&
        window.checkoutAddressList.value === ${JSON.stringify(syntheticAddress)}`), true, "Changing the courier fare must preserve the address selector and selected premise");
      assert.equal(await browser.evaluate(`document.getElementById('co-billing-address').value`), contact["co-billing-address"], "Lookup must preserve the separate billing address");
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`), true, "Selecting an address does not accept terms or enable payment");
      await checkLayout(browser, {
        origin, name: "checkout-delivery", widths, anchor: '[data-testid="checkout-step-heading-02"]', label: 'label[for="co-delivery-address"]',
        controls: ['[data-testid="fulfilment-pickup"]', '[data-testid="fulfilment-delivery"]', "#co-delivery-address-choice", "#co-delivery-address", '[data-testid="checkout-delivery-terms"]'],
      });
      console.log("PASS real checkout layout and loaded fonts at 320, 390, 768, 1024 and 1440 CSS pixels.");
      await browser.evaluate(`(() => {
        const panel = document.querySelector('[aria-labelledby="cookie-consent-title"]');
        [...panel.querySelectorAll('button')].find(button => button.textContent.trim() === 'Reject').click();
      })()`);
      await until(() => browser.evaluate(`!document.getElementById('cookie-consent-title') && localStorage.getItem('dbc_ga_consent') === 'denied'`), "Cookie refusal did not persist");
      await browser.evaluate(`[...document.querySelectorAll('footer button')].find(button => button.textContent.trim() === 'Cookie settings').click()`);
      await until(() => browser.evaluate(`document.activeElement?.getAttribute('aria-labelledby') === 'cookie-consent-title'`), "The footer did not reopen and focus the inline cookie settings");
      const lookupStatuses = await browser.evaluate(`(async()=>{const statuses=[];for(let attempt=0;attempt<5;attempt++){const response=await fetch('/api/checkout-delivery-addresses?postcode=SW1A%202AA');statuses.push(response.status);}return statuses;})()`);
      assert.deepEqual(lookupStatuses, [200, 200, 200, 200, 429], "The real local Convex rate limiter includes the lookup made by the selection control");
      console.log(`PASS real browser, Next address route and local Convex limiter: typing a complete postcode automatically finds addresses, credits the provider, preserves the selected premise through fare changes, and requires delivery consent. ${providerName} address data is synthetic.`);
      await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').click()`);
      await fillFields({ "co-delivery-postcode": "SW1A 2AA" });
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked &&
        document.getElementById('co-delivery-address-choice') === window.checkoutAddressList`), true,
        "Formatting the same delivery postcode preserves the current fare, address and consent");
      await checkSignedCheckout(contact["co-name"], "Guest delivery");
    }
    if (signedIn) {
      const shortWindowBasket = Array.from({ length: 8 }, (_, index) => {
        const date = day(start + index * 86_400_000);
        return { ...basket[0], key: listingId + ":short-window:" + index, start: date, end: date, pickupTime: "10:00", returnTime: "12:00" };
      });
      await openSchedule(shortWindowBasket, signedIn);
      await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').click()`);
      await checkSignedCheckout(signedIn.name, "Signed-in pickup", async () => {
        const screenshotDirectory = process.env.DBC_CHECKOUT_SCREENSHOT_DIR;
        let lastPoint;
        for (const [width, height] of [[1280, 480], [1024, 600], [390, 500], [320, 560]]) {
          await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
          await browser.cmd("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
          await browser.evaluate(`(async () => {
            document.activeElement?.blur();
            scrollTo({ top: 0, behavior: "instant" });
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          })()`);
          for (const testId of ["checkout-due", "checkout-pay-button"]) {
            const description = `${testId} with ${shortWindowBasket.length} items at ${width}×${height}`;
            let target;
            const readTarget = scroll => browser.evaluate(`(async () => {
                await document.fonts.ready;
                const pay = document.querySelector('[data-testid="checkout-pay-button"]');
                const sample = (extra) => ({ ...extra, fullyVisible: false, unobstructed: false, width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, buttonEnabled: pay?.disabled === false, itemCount: document.querySelectorAll('[data-testid="checkout-summary-item"]').length });
                const openList = document.querySelector('[role="listbox"]');
                if (openList) {
                  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
                  return sample({ dismissedOpenList: true, hit: 'open-listbox' });
                }
                const openDrawer = document.querySelector('aside[aria-hidden="false"]');
                if (openDrawer?.querySelector('h2')?.textContent?.includes('Your kit')) {
                  openDrawer.querySelector('button[aria-label="Close"]')?.click();
                  return sample({ dismissedDrawer: true, hit: 'open-drawer' });
                }
                const element = document.querySelector('[data-testid="${testId}"]');
                if (${scroll}) {
                  element.scrollIntoView({ block: "center", behavior: "instant" });
                  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                }
                const bounds = element.getBoundingClientRect();
                const x = bounds.left + bounds.width / 2;
                const y = bounds.top + bounds.height / 2;
                const hit = document.elementFromPoint(x, y);
                const dialog = hit?.closest('[role="dialog"], [aria-modal="true"]');
                if (dialog && !element.contains(dialog)) {
                  (dialog.querySelector('button[aria-label="Close"], button[aria-label="Cancel"], button') ?? dialog).click();
                  return sample({ dismissedDialog: dialog.getAttribute('aria-label') || dialog.id || dialog.getAttribute('role'), hit: 'open-dialog' });
                }
                return {
                  x, y,
                  width: innerWidth,
                  height: innerHeight,
                  scrollWidth: document.documentElement.scrollWidth,
                  buttonEnabled: document.querySelector('[data-testid="checkout-pay-button"]').disabled === false,
                  fullyVisible: bounds.width > 0 && bounds.height > 0 && bounds.left >= -1 && bounds.right <= innerWidth + 1 && bounds.top >= 0 && bounds.bottom <= innerHeight,
                  unobstructed: !!hit && element.contains(hit),
                  hit: hit?.closest('[data-testid]')?.dataset.testid ?? hit?.tagName,
                  hitClass: typeof hit?.className === 'string' ? hit.className.slice(0, 180) : '',
                  bounds: bounds.toJSON(),
                  itemCount: document.querySelectorAll('[data-testid="checkout-summary-item"]').length,
                  visualViewport: visualViewport && { left: visualViewport.offsetLeft, top: visualViewport.offsetTop, scale: visualViewport.scale },
                };
            })()`);
            try {
              await until(async () => {
                target = await readTarget(false);
                if (target.fullyVisible && target.unobstructed) return true;
                target = await readTarget(true);
                return target.fullyVisible && target.unobstructed;
              }, `${description} could not be reached by scrolling`, 4_000);
            } catch (error) {
              throw Error(`${error.message}. Last sample: ${JSON.stringify(target)}`, { cause: error });
            }
            assert.equal(target.width, width, description);
            assert.equal(target.height, height, description);
            assert.equal(target.itemCount, shortWindowBasket.length, description);
            assert(target.scrollWidth <= width, `${description} page overflows: ${target.scrollWidth}px`);
            assert(target.buttonEnabled, `${description} must keep the signed quote payable`);
            const visual = target.visualViewport;
            lastPoint = visual
              ? { x: (target.x - visual.left) * visual.scale, y: (target.y - visual.top) * visual.scale }
              : { x: target.x, y: target.y };
          }
          if (screenshotDirectory) {
            const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
            fs.writeFileSync(path.join(screenshotDirectory, `checkout-eight-item-payment-${width}x${height}.png`), Buffer.from(screenshot.data, "base64"));
          }
        }
        console.log("PASS real browser: the eight-item total and enabled payment button can be scrolled into view and hit on short desktop and phone screens.");
        return lastPoint;
      });
    }
    assert.equal(duplicateKeyWarnings, 0, "Signed-in checkout must not reuse React keys across account prompt siblings");
    console.log(`PASS real browser and local Convex: guest delivery${signedIn ? " and signed-in pickup" : ""} accepted a profile photo and signed agreement, then blocked payment when provider readiness was removed and recovered when it returned.`);
  } catch (error) {
    console.error(serverOutput);
    if (browserErrors.length) console.error("Browser exceptions", browserErrors);
    if (chromeOutput) console.error(chromeOutput);
    if (browser) console.error(await browser.evaluate("document.body.innerText.slice(-2200)").catch(() => ""));
    throw error;
  } finally {
    browser?.close();
    if (oldCdp === undefined) delete process.env.DBC_CDP_URL;
    else process.env.DBC_CDP_URL = oldCdp;
    for (const child of [chrome, server]) if (child.pid) {
      try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    }
    const activeChildren = () => [chrome, server].filter(child => child.pid && child.exitCode === null && child.signalCode === null);
    for (let attempt = 0; attempt < 30 && activeChildren().length; attempt += 1) await delay(100);
    for (const child of activeChildren()) {
      try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    }
  }
};
