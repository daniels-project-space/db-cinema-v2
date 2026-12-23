const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const bannerSource = fs.readFileSync(path.join(root, "src/components/LoopingBannerVideo.tsx"), "utf8");
assert.match(bannerSource, /video\.addEventListener\("error", onMediaError\)/, "the banner subscribes to media source errors");
assert.match(bannerSource, /switchToWebmAfterMediaError\(video, mp4, webm\)/, "the banner uses the browser-tested fallback helper");
const chrome = [process.env.CHROME_BIN, "/usr/bin/google-chrome", "/snap/bin/chromium"]
  .find((candidate) => candidate && fs.existsSync(candidate));
assert(chrome, "a local Chrome or Chromium browser is required for this regression");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-banner-codec-"));
let server;
let browser;
let browserProcess;

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 30_000 });
  assert.equal(result.status, 0, command + " failed" + (result.signal ? ` (${result.signal})` : "") + ":\n" + (result.error?.message || result.stderr || result.stdout || "no output"));
  return result.stdout;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getJson(url) {
  const response = await fetch(url);
  assert(response.ok, "Chrome DevTools returned HTTP " + response.status);
  return response.json();
}

async function startBrowser(url) {
  const profile = fs.mkdtempSync(path.join(tempDir, "chrome-profile-"));
  const launch = await launchHeadlessChrome({ userDataDir: profile, binary: chrome, extraFlags: ["--autoplay-policy=no-user-gesture-required"] });
  const process = launch.chrome;
  const port = launch.port;
  browserProcess = process;

  let targets;
  const targetDeadline = Date.now() + 10_000;
  while (!targets && Date.now() < targetDeadline) {
    try {
      targets = await getJson("http://127.0.0.1:" + port + "/json/list");
    } catch {
      await delay(100);
    }
  }
  const page = targets?.find((target) => target.type === "page");
  assert(page?.webSocketDebuggerUrl, "Chrome did not expose a page target");

  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  });
  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  await command("Page.enable");
  await command("Runtime.enable");
  await command("Page.navigate", { url });

  return {
    async readResult() {
      const response = await command("Runtime.evaluate", {
        expression: "({state: document.documentElement?.dataset.result || '', code: document.documentElement?.dataset.mp4ErrorCode || '', detail: document.querySelector('#result')?.textContent || ''})",
        returnByValue: true,
      });
      return response.result?.value;
    },
    async close() {
      socket.close();
      await launch.close();
    },
  };
}

function corruptMp4Samples(filePath) {
  const bytes = fs.readFileSync(filePath);
  let offset = 0;
  let corrupted = false;
  while (offset + 8 <= bytes.length) {
    let size = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    let headerSize = 8;
    if (size === 1) {
      size = Number(bytes.readBigUInt64BE(offset + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = bytes.length - offset;
    }
    assert(size >= headerSize && offset + size <= bytes.length, "invalid MP4 box at " + offset);
    if (type === "mdat") {
      bytes.fill(0, offset + headerSize, offset + size);
      corrupted = true;
    }
    offset += size;
  }
  assert(corrupted, "generated MP4 fixture contains a media-data box");
  fs.writeFileSync(filePath, bytes);
}

function browserPage() {
  return [
    "<!doctype html><html><head><meta charset=\"utf-8\"><title>Banner codec fallback fixture</title></head>",
    "<body><video id=\"fixture\" muted playsinline></video><pre id=\"result\">running</pre>",
    "<script type=\"module\">",
    "import { chooseFilmSource, switchToWebmAfterMediaError } from \"/filmMedia.js\";",
    "const video = document.querySelector(\"#fixture\");",
    "const result = document.querySelector(\"#result\");",
    "const mp4 = \"/decode-fails.mp4\";",
    "const webm = \"/valid.webm\";",
    "const nativeCanPlayType = HTMLMediaElement.prototype.canPlayType;",
    "HTMLMediaElement.prototype.canPlayType = function(type) {",
    "  if (type === 'video/mp4; codecs=\"avc1\"') return \"probably\";",
    "  return nativeCanPlayType.call(this, type);",
    "};",
    "const selected = chooseFilmSource(video, mp4, webm);",
    "if (selected !== mp4) {",
    "  document.documentElement.dataset.result = \"failed\";",
    "  result.textContent = \"MP4 was not selected despite canPlayType advertising support\";",
    "} else if (video.canPlayType('video/mp4; codecs=\"avc1\"') !== \"probably\") {",
    "  document.documentElement.dataset.result = \"failed\";",
    "  result.textContent = \"MP4 support was not advertised\";",
    "} else {",
    "  video.dataset.activeSrc = selected;",
    "  video.addEventListener(\"error\", () => {",
    "    const errorCode = video.error?.code;",
    "    document.documentElement.dataset.mp4ErrorCode = String(errorCode);",
    "    if (!switchToWebmAfterMediaError(video, mp4, webm)) {",
    "      document.documentElement.dataset.result = \"failed\";",
    "      result.textContent = \"fallback rejected media error code \" + errorCode;",
    "      return;",
    "    }",
    "    video.addEventListener(\"playing\", () => {",
    "      const usedWebm = video.dataset.activeSrc === webm && video.currentSrc.endsWith(webm);",
    "      document.documentElement.dataset.result = usedWebm ? \"passed\" : \"failed\";",
    "      result.textContent = usedWebm ? \"MP4 error \" + errorCode + \"; WebM decoded and played\" : \"WebM playback did not start\";",
    "    }, { once: true });",
    "    void video.play().catch((error) => {",
    "      document.documentElement.dataset.result = \"failed\";",
    "      result.textContent = \"WebM play rejected: \" + error.name;",
    "    });",
    "  }, { once: true });",
    "  video.src = selected;",
    "  video.load();",
    "  void video.play().catch(() => {});",
    "}",
    "setTimeout(() => {",
    "  if (!document.documentElement.dataset.result) {",
    "    document.documentElement.dataset.result = \"failed\";",
    "    result.textContent = \"timed out waiting for the browser media error and WebM playback\";",
    "  }",
    "}, 12000);",
    "</script></body></html>",
  ].join("\n");
}

async function main() {
  const mp4Path = path.join(tempDir, "decode-fails.mp4");
  const webmPath = path.join(tempDir, "valid.webm");
  run("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=64x64:d=1:r=10",
    "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-y", mp4Path,
  ]);
  corruptMp4Samples(mp4Path);
  run("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=blue:s=64x64:d=1:r=10",
    "-an", "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-pix_fmt", "yuv420p", "-y", webmPath,
  ]);

  const ts = require("typescript");
  const mediaSource = fs.readFileSync(path.join(root, "src/lib/filmMedia.ts"), "utf8");
  const filmMediaModule = ts.transpileModule(mediaSource, {
    compilerOptions: { module: ts.ModuleKind.ES2020, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const { outputFiles } = await require("esbuild").build({
    stdin: {
      contents: `import React from "react";
        import {createRoot} from "react-dom/client";
        import {LoopingBannerVideo} from "./src/components/LoopingBannerVideo";
        createRoot(document.querySelector("main")).render(<LoopingBannerVideo src="/decode-fails.mp4" webmSrc="/valid.webm" poster="" />);`,
      resolveDir: root,
      loader: "tsx",
    },
    alias: { "@": path.join(root, "src") },
    bundle: true,
    jsx: "automatic",
    write: false,
  });
  let bannerMp4Requests = 0;
  let countBannerRequests = false;

  server = http.createServer((request, response) => {
    const pathname = new URL(request.url, "http://127.0.0.1").pathname;
    if (pathname === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(browserPage());
    } else if (pathname === "/banner") {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(`<!doctype html><main></main><pre id="result"></pre><script>
        if (location.search === "?retry") {
          const play = HTMLMediaElement.prototype.play;
          let attempts = 0;
          HTMLMediaElement.prototype.play = function() {
            if (this.dataset.activeSrc?.endsWith("/valid.webm") && ++attempts === 1) {
              this.autoplay = false;
              this.pause();
              return Promise.reject(new DOMException("Temporary autoplay failure", "NotAllowedError"));
            }
            return play.call(this);
          };
          document.addEventListener("playing", () => { if (attempts < 2) document.documentElement.dataset.result = "failed"; }, true);
        }
        const native = HTMLMediaElement.prototype.canPlayType;
        HTMLMediaElement.prototype.canPlayType = function(type) {
          return type.includes("avc1") ? "probably" : native.call(this, type);
        };
        let played = false;
        document.addEventListener("playing", event => {
          const video = event.target;
          if (played || !video.currentSrc.endsWith("/valid.webm")) return;
          played = true;
          document.dispatchEvent(new Event("visibilitychange"));
          setTimeout(() => {
            const stayedOnFallback = video.currentSrc.endsWith("/valid.webm") && !video.paused;
            document.documentElement.dataset.result = stayedOnFallback ? "passed" : "failed";
            document.querySelector("#result").textContent = video.currentSrc;
          }, 500);
        }, true);
      </script><script src="/banner.js"></script>`);
    } else if (pathname === "/banner.js") {
      response.setHeader("Content-Type", "text/javascript");
      response.end(outputFiles[0].text);
    } else if (pathname === "/filmMedia.js") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      response.end(filmMediaModule);
    } else if (pathname === "/decode-fails.mp4" || pathname === "/valid.webm") {
      if (countBannerRequests && pathname.endsWith(".mp4")) bannerMp4Requests++;
      const filePath = pathname.endsWith(".mp4") ? mp4Path : webmPath;
      response.writeHead(200, {
        "Content-Type": pathname.endsWith(".mp4") ? "video/mp4" : "video/webm",
        "Content-Length": fs.statSync(filePath).size,
        "Cache-Control": "no-store",
      });
      fs.createReadStream(filePath).pipe(response);
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const url = "http://127.0.0.1:" + address.port + "/";
  browser = await startBrowser(url);
  let result;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    result = await browser.readResult();
    if (result?.state) break;
    await delay(100);
  }
  assert.equal(result?.state, "passed", "browser fixture result: " + JSON.stringify(result));
  assert.match(result.code, /^(3|4)$/, "fixture reached a media decode/source error");
  assert.match(result.detail, /WebM decoded and played/, "valid WebM fallback played in the browser");
  console.log("PASS banner codec fallback: MP4 was advertised, Chromium raised media error " + result.code + ", and the WebM fallback played.");
  await browser.close();
  countBannerRequests = true;
  browser = await startBrowser(url + "banner");
  result = null;
  for (let attempt = 0; attempt < 120; attempt++) {
    result = await browser.readResult();
    if (result?.state) break;
    await delay(100);
  }
  assert.equal(result?.state, "passed", "banner resumes using its working source");
  assert.equal(bannerMp4Requests, 1, "visibility resync does not reload the known broken MP4");
  await browser.close();
  browser = await startBrowser(url + "banner?retry");
  result = null;
  for (let attempt = 0; attempt < 120; attempt++) {
    result = await browser.readResult();
    if (result?.state) break;
    await delay(100);
  }
  assert.equal(result?.state, "passed", "a transient autoplay rejection recovers without a user gesture");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close();
    else if (browserProcess?.exitCode === null) {
      browserProcess.kill("SIGTERM");
      await delay(500);
      if (browserProcess.exitCode === null) browserProcess.kill("SIGKILL");
    }
    if (server?.listening) server.close();
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
