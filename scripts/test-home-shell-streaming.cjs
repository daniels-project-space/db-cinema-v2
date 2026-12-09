const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { existsSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:net");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

// Run after npm run build with NEXT_PUBLIC_CONVEX_URL configured.
const releaseFile = process.env.DBC_HOME_FIXTURE_RELEASE_FILE;

if (releaseFile) {
  const fetchOriginal = globalThis.fetch;
  const replies = new Map([
    ["catalog:publicRevision", `home-shell-fixture-${releaseFile}`],
    ["settings:get", {}],
    ["catalog:bestSellers", []],
    ["catalog:categories", [{ name: "Cameras", count: 217 }]],
    ["reviews:listVerifiedHyggloHighlights", []],
  ]);
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname !== "/api/query") return fetchOriginal(input, init);
    const { path } = JSON.parse(init?.body ?? await input.clone().text());
    assert(replies.has(path), `Unexpected public query: ${path}`);
    while (!existsSync(releaseFile)) await delay(25);
    return Response.json({ status: "success", value: replies.get(path) });
  };
} else {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

async function run() {
  const temp = mkdtempSync(join(tmpdir(), "dbc-home-shell-"));
  const release = join(temp, "release");
  const port = await getPort();
  const next = spawn(process.execPath, [
    "--require", __filename, require.resolve("next/dist/bin/next"),
    "start", "-H", "127.0.0.1", "-p", String(port),
  ], {
    cwd: join(__dirname, ".."),
    env: { ...process.env, DBC_HOME_FIXTURE_RELEASE_FILE: release, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOutput = "";
  next.stdout.on("data", (chunk) => { serverOutput += chunk; });
  next.stderr.on("data", (chunk) => { serverOutput += chunk; });
  const origin = `http://127.0.0.1:${port}`;
  try {
    const startupDeadline = Date.now() + 10_000;
    while (!serverOutput.includes("Ready in")) {
      assert.equal(next.exitCode, null, serverOutput);
      assert(Date.now() < startupDeadline, "The production server must start");
      await delay(50);
    }

    // Release the catalogue only after the initial HTML contains the booking link.
    const started = Date.now();
    const response = await fetch(origin, {
      headers: {
        "accept-encoding": "identity",
        "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(12_000),
    });
    assert.equal(response.status, 200);
    const decoder = new TextDecoder();
    let markup = "";
    let firstHtmlMs;
    let shellMs;
    for await (const chunk of response.body) {
      firstHtmlMs ??= Date.now() - started;
      markup += decoder.decode(chunk, { stream: true });
      if (shellMs === undefined && markup.includes('data-testid="home-hero"')
          && /<a\b[^>]*href="\/gear"[^>]*>[^<]*Book rental gear/i.test(markup)) {
        assert(!existsSync(release));
        assert(markup.includes("/intro-poster.jpg"), "The first frame should be in the opening shell");
        assert(!markup.includes('class="page-in"'), "The opening shell should not wait behind the route fade");
        assert(!markup.includes('id="reviews"'), "Below-hero content should still be waiting");
        shellMs = Date.now() - started;
        writeFileSync(release, "");
      }
    }
    assert.notEqual(shellMs, undefined, "The hero booking anchor must stream while Convex is pending");
    assert(markup.includes('id="reviews"'), "The rest of the homepage must render after the backend responds");
    assert(markup.includes("items for hire"), "The released catalogue counts reach the homepage");
    assert(markup.replaceAll("<!-- -->", "").includes("217+ bodies"), "The catalogue count streams into the desktop hero");
    assert.equal(markup.match(/data-testid="home-hero"/g)?.length, 1, "The hero is mounted once");
    console.log(JSON.stringify({ firstHtmlMs, shellMs, fullPageMs: Date.now() - started }));
  } catch (error) {
    throw new Error(`Homepage did not stream with a pending catalogue.\n${serverOutput}`, { cause: error });
  } finally {
    next.kill();
    rmSync(temp, { recursive: true, force: true });
  }
}

function getPort() {
  return new Promise((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}
