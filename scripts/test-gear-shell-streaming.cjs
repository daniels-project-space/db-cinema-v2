const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { existsSync, mkdtempSync, readFileSync, writeFileSync } = require("node:fs");
const { rm } = require("node:fs/promises");
const { createServer } = require("node:net");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

// Run against npm run build with NEXT_PUBLIC_CONVEX_URL configured.
const fixture = process.env.DBC_GEAR_STREAMING_FIXTURE;
if (fixture) {
  const fetchOriginal = globalThis.fetch;
  const replies = new Map([
    ["catalog:publicRevision", `gear-shell-${fixture}`],
    ["catalog:discovery", {
      page: [{ slug: "fixture-cinema-camera", title: "Fixture cinema camera", category: "Cameras", image: null, lastModified: 1 }],
      isDone: true,
      continueCursor: "",
    }],
    ["settings:get", {}],
  ]);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname !== "/api/query") {
      assert.equal(url.hostname, "127.0.0.1", `Unexpected network request: ${url.pathname}`);
      return fetchOriginal(input, init);
    }
    const { path } = JSON.parse(init?.body ?? await input.clone().text());
    assert(replies.has(path), `Unexpected public query: ${path}`);
    if (path === "catalog:discovery") {
      writeFileSync(join(fixture, "directory-waiting"), "");
      while (!existsSync(join(fixture, "release"))) await delay(25);
    }
    return Response.json({ status: "success", value: replies.get(path) });
  };
} else {
  run().catch(error => { console.error(error); process.exitCode = 1; });
}

async function until(check, timeout, message) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(50);
  }
  assert.fail(message);
}

async function run() {
  const fixture = mkdtempSync(join(tmpdir(), "dbc-gear-streaming-"));
  const root = join(__dirname, "..");
  const helper = readFileSync(join(__dirname, "test-membership-browser.cjs"), "utf8");
  const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
  const port = await new Promise((resolve, reject) => {
    const socket = createServer().once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const { port } = socket.address();
      socket.close(error => error ? reject(error) : resolve(port));
    });
  });
  const origin = `http://127.0.0.1:${port}`;
  const next = spawn(process.execPath, ["--require", __filename, require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: root,
    env: { ...process.env, DBC_GEAR_STREAMING_FIXTURE: fixture, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOutput = "";
  next.stdout.on("data", chunk => { serverOutput += chunk; });
  next.stderr.on("data", chunk => { serverOutput += chunk; });
  let chrome;
  let browser;
  try {
    await until(() => serverOutput.includes("Ready in"), 10000, "The production server must start");
    const profile = join(fixture, "chrome");
    chrome = spawn("/opt/google/chrome/chrome", [
      "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0",
      `--user-data-dir=${profile}`, "about:blank",
    ], { stdio: "ignore" });
    const devtools = join(profile, "DevToolsActivePort");
    await until(() => existsSync(devtools), 10000, "Chrome must start");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${readFileSync(devtools, "utf8").split("\n")[0]}`;
    browser = await connect("about:blank");
    await browser.cmd("Page.enable");
    await browser.cmd("Network.enable");
    await browser.cmd("Network.setBlockedURLs", { urls: ["https://*", "wss://*"] });
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    const gearUrl = `${origin}/gear`;
    let navigationCommitted = false;
    browser.on(event => {
      if (event.method === "Page.frameNavigated" && event.params.frame.url === gearUrl) navigationCommitted = true;
    });
    const navigation = browser.cmd("Page.navigate", { url: gearUrl });
    navigation.catch(() => {});
    await until(() => existsSync(join(fixture, "directory-waiting")), 10000, "The real route must request the Convex directory");
    // Let Chrome commit the document before probing its DOM.
    await until(() => navigationCommitted, 6000, "The real /gear document must commit while the directory query is held");
    await navigation;
    await until(() => browser.evaluate(`!!document.querySelector('#gear-toolbar')`).catch(() => false), 6000, "The real catalogue toolbar must appear while the directory query is held");
    const shellIsVisible = `(() => {
      const toolbar = document.querySelector('#gear-toolbar');
      const heading = document.querySelector('h1');
      if (!toolbar || !heading || document.fonts.status !== 'loaded') return false;
      const searchBox = toolbar.querySelector('input');
      if (!searchBox) return false;
      const rect = searchBox.getBoundingClientRect();
      if (!rect.width || rect.top < 0 || rect.bottom > innerHeight || !searchBox.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) return false;
      for (let node = searchBox; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.visibility !== 'visible' || Number(style.opacity) < 0.95) return false;
      }
      return location.pathname === '/gear' && /Equipment Hire London/.test(document.title)
        && getComputedStyle(heading).fontFamily !== getComputedStyle(searchBox).fontFamily
        && !document.querySelector('a[href="/gear/fixture-cinema-camera"]');
    })()`;
    await until(() => browser.evaluate(shellIsVisible), 6000, "The real /gear toolbar must be visible and reachable before SEO discovery returns");
    if (process.env.DBC_GEAR_STREAMING_SCREENSHOT) {
      const shot = await browser.cmd("Page.captureScreenshot", { format: "png" });
      writeFileSync(process.env.DBC_GEAR_STREAMING_SCREENSHOT, Buffer.from(shot.data, "base64"));
    }
    writeFileSync(join(fixture, "release"), "");
    await until(() => browser.evaluate(`document.querySelector('a[href="/gear/fixture-cinema-camera"]')?.textContent === 'Fixture cinema camera'`), 10000, "The canonical equipment directory must render after Convex returns");
    assert.equal(await browser.evaluate(`document.querySelectorAll('#gear-toolbar').length`), 1, "The gear shell is mounted only once");
    console.log("PASS /gear mobile browser paints the real catalogue toolbar while Convex discovery is held, then renders the indexable listing link without remounting.");
  } catch (error) {
    throw new Error(`Gear directory did not stream independently.\n${serverOutput}`, { cause: error });
  } finally {
    writeFileSync(join(fixture, "release"), "");
    browser?.close();
    for (const child of [chrome, next]) {
      if (child?.exitCode !== null) continue;
      const exit = new Promise(resolve => child.once("exit", resolve));
      child.kill();
      await Promise.race([exit, delay(2000)]);
    }
    await delay(350);
    await rm(fixture, { recursive: true, force: true, maxRetries: 15, retryDelay: 100 }).catch(error => {
      console.warn("Temporary browser data could not be removed:", error.message);
    });
  }
}
