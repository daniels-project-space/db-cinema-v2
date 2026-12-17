const assert = require("node:assert/strict");
const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");

(async () => {
  const started = Date.now();
  await assert.rejects(
    launchHeadlessChrome({ binary: "/no/such/chrome", deadlineMs: 30000 }),
    (error) => error.code === "ENOENT",
    "A missing Chrome binary fails immediately",
  );
  assert(Date.now() - started < 3000, "A missing binary is not retried for the full startup deadline");

  const quick = Date.now();
  await assert.rejects(
    launchHeadlessChrome({ binary: "/bin/false", deadlineMs: 800 }),
    /DevToolsActivePort/,
    "A process that exits before publishing a port still fails",
  );
  const elapsed = Date.now() - quick;
  assert(elapsed < 4000, `A dead Chrome process does not wait out both full deadlines (${elapsed}ms)`);

  const browser = await launchHeadlessChrome({ deadlineMs: 30000 });
  try {
    assert(/^\d+$/.test(browser.port), "A live Chrome publishes a numeric DevTools port");
    assert(browser.chrome.exitCode === null, "The launched Chrome is still running");
  } finally {
    await browser.close();
  }
  console.log("PASS headless Chrome launcher: missing binary is not retried, a dead process fails, and a live Chrome publishes its port.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
