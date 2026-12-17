const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function chromeBinary() {
  const candidates = [process.env.DBC_CHROME_PATH, process.env.CHROME_BIN, process.env.DBC_CHROMIUM_PATH, "/opt/google/chrome/chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0];
}

function launchErrorText(error) {
  return error ? error.message || String(error) : "";
}

async function stopChrome(chrome) {
  if (!chrome || chrome.exitCode !== null || chrome.signalCode) return;
  const exited = new Promise((resolve) => chrome.once("exit", resolve));
  chrome.kill("SIGKILL");
  await Promise.race([exited, wait(2000)]);
}

async function readDevToolsPort(chrome, profile, deadlineMs) {
  const portFile = path.join(profile, "DevToolsActivePort");
  const started = Date.now();
  let stderr = "";
  const onStderr = (chunk) => { stderr = (stderr + chunk.toString()).slice(-1600); };
  chrome.stderr?.on("data", onStderr);
  let spawnError = null;
  chrome.once("error", (error) => { spawnError = error; });
  while (Date.now() - started < deadlineMs) {
    if (spawnError) return { port: "", stderr, spawnError, exitCode: chrome.exitCode, signal: chrome.signalCode };
    if (chrome.exitCode !== null || chrome.signalCode) break;
    try {
      const port = fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0].trim();
      if (/^\d+$/.test(port)) return { port, stderr };
    } catch { /* Chrome has not published the port yet. */ }
    await wait(100);
  }
  return { port: "", stderr, spawnError, exitCode: chrome.exitCode, signal: chrome.signalCode };
}

/**
 * Isolated headless Chrome for browser tests.
 * Each attempt gets its own profile. A slow or wedged start is killed and
 * retried once; a missing binary is not retried.
 */
async function launchHeadlessChrome({ directory, binary, deadlineMs = 30000 } = {}) {
  const ownedDirectory = !directory;
  const root = directory || fs.mkdtempSync(path.join(os.tmpdir(), "dbc-chrome-"));
  const executable = binary || chromeBinary();
  let last = { stderr: "", exitCode: null, signal: null };
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const profile = path.join(root, `profile-${attempt}`);
      fs.mkdirSync(profile, { recursive: true });
      const chrome = spawn(executable, [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--disable-background-networking",
        "--disable-extensions",
        "--no-first-run",
        "--no-default-browser-check",
        "--remote-debugging-port=0",
        `--user-data-dir=${profile}`,
        "about:blank",
      ], { stdio: ["ignore", "ignore", "pipe"] });
      const ready = await readDevToolsPort(chrome, profile, deadlineMs);
      if (ready.spawnError && ready.spawnError.code === "ENOENT") {
        await stopChrome(chrome);
        throw ready.spawnError;
      }
      if (ready.port) {
        return {
          chrome,
          port: ready.port,
          profile,
          directory: root,
          async close() { await stopChrome(chrome); },
        };
      }
      last = ready;
      await stopChrome(chrome);
      await fs.promises.rm(profile, { recursive: true, force: true });
    }
  } catch (error) {
    if (ownedDirectory) await fs.promises.rm(root, { recursive: true, force: true });
    throw error;
  }
  if (ownedDirectory) await fs.promises.rm(root, { recursive: true, force: true });
  const exit = last.exitCode != null ? ` exit ${last.exitCode}` : "";
  const signal = last.signal ? ` signal ${last.signal}` : "";
  const detail = last.stderr ? `: ${last.stderr.trim().slice(-500)}` : launchErrorText(last.spawnError);
  throw Error(`Headless Chrome did not publish DevToolsActivePort within ${deadlineMs}ms after one fresh-profile retry${exit}${signal}${detail ? ` ${detail}` : ""}`);
}

module.exports = { launchHeadlessChrome, chromeBinary };
