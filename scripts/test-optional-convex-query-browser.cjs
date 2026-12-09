const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const browserSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", browserSource.slice(0, browserSource.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const sourcePath = "src/lib/useOptionalConvexQuery.ts";

const fixture = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { anyApi, getFunctionName } from "convex/server";
import { useOptionalConvexQuery } from "./src/lib/useOptionalConvexQuery";

const convex = new ConvexReactClient("http://127.0.0.1:3210", { logger: false, warnOnUnsavedChanges: false });
const watches = new Set();
const failedKeys = new Set();
// Stub only transport. Convex's real React hooks and QueriesObserver run unchanged.
convex.watchQuery = (query, { token }) => {
  const key = getFunctionName(query) + ":" + token;
  return {
    localQueryResult() {
      if (failedKeys.has(key)) throw new Error("Synthetic provider exception");
      return key;
    },
    onUpdate(callback) {
      const watch = { key, callback };
      watches.add(watch);
      return () => watches.delete(watch);
    },
  };
};
window.activeQueries = () => [...watches].map(watch => watch.key);
window.failCurrentQuery = () => {
  for (const { key, callback } of watches) {
    failedKeys.add(key);
    callback();
  }
};
class Boundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() { return this.state.error ? <p id="crash">{this.state.error.message}</p> : this.props.children; }
}
function App() {
  const [count, setCount] = useState(0);
  const [token, setToken] = useState("synthetic-owner-1");
  const [email, setEmail] = useState(false);
  const [paused, setPaused] = useState(false);
  const result = useOptionalConvexQuery(email ? anyApi.email.status : anyApi.messages.unread, paused ? "skip" : { token });
  return <main>
    <p id="conversation">Synthetic rental conversation</p>
    <output id="result">{result.failed ? "Optional status unavailable" : result.data ?? "Waiting"}</output>
    <button id="rerender" onClick={() => setCount(count + 1)}>Render {count}</button>
    <button id="switch-account" onClick={() => setToken("synthetic-owner-2")}>Switch account</button>
    <button id="switch-query" onClick={() => setEmail(true)}>Switch channel</button>
    <button id="skip" onClick={() => setPaused(!paused)}>Toggle optional query</button>
  </main>;
}
createRoot(document.getElementById("root")).render(<ConvexProvider client={convex}><Boundary><App /></Boundary></ConvexProvider>);
`;

(async () => {
  // A baseline override lets release reviewers verify that this test fails on the previous commit.
  const baseline = process.env.DBC_OPTIONAL_QUERY_BASELINE;
  const plugins = baseline ? [{
    name: "optional-query-baseline",
    setup(build) {
      build.onLoad({ filter: /useOptionalConvexQuery\.ts$/ }, () => ({
        contents: execFileSync("git", ["show", `${baseline}:${sourcePath}`], { cwd: root, encoding: "utf8" }),
        loader: "ts",
        resolveDir: path.join(root, "src/lib"),
      }));
    },
  }] : [];
  const bundled = await esbuild.build({
    stdin: { contents: fixture, resolveDir: root, loader: "tsx" }, bundle: true, write: false,
    platform: "browser", jsx: "automatic", define: { "process.env.NODE_ENV": JSON.stringify("production") }, plugins,
  });
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") {
      response.setHeader("Content-Type", "text/javascript");
      return response.end(bundled.outputFiles[0].text);
    }
    response.end('<!doctype html><meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script>');
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-optional-query-"));
  const chrome = spawn(process.env.CHROME_BIN || "/opt/google/chrome/chrome", [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  ], { stdio: "ignore" });
  let client;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) {
      try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; }
      catch { await wait(50); }
    }
    assert(port, "Isolated Chromium starts");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    async function expectQuery(text, keys) {
      for (let attempt = 0; attempt < 100; attempt++) {
        const state = await client.evaluate(`({
          conversation: !!document.querySelector('#conversation'),
          result: document.querySelector('#result')?.textContent,
          crash: document.querySelector('#crash')?.textContent,
          keys: window.activeQueries?.()
        })`).catch(() => null);
        assert(!state?.crash, `The real Convex hook crashed during a conversation rerender: ${state?.crash}`);
        if (state?.conversation && state.result === text && JSON.stringify(state.keys) === JSON.stringify(keys)) return;
        await wait(50);
      }
      assert.fail(`Rendered conversation did not settle on ${text}`);
    }
    const click = id => client.evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
    const first = "messages:unread:synthetic-owner-1";
    const second = "messages:unread:synthetic-owner-2";
    const email = "email:status:synthetic-owner-2";
    await expectQuery(first, [first]);
    for (let index = 0; index < 3; index++) {
      await click("rerender");
      await expectQuery(first, [first]);
    }
    assert.equal(await client.evaluate("document.getElementById('rerender').textContent"), "Render 3");
    await click("switch-account");
    await expectQuery(second, [second]);
    await click("switch-query");
    await expectQuery(email, [email]);
    await click("skip");
    await expectQuery("Waiting", []);
    await click("skip");
    await expectQuery(email, [email]);
    await client.evaluate("window.failCurrentQuery()");
    await expectQuery("Optional status unavailable", [email]);
    console.log("PASS real Convex React subscriptions handle unrelated rerenders, account/channel changes, skipping, and optional query errors.");
  } finally {
    client?.close();
    if (chrome.exitCode === null) {
      const exited = new Promise(resolve => chrome.once("exit", resolve));
      chrome.kill();
      await exited;
    }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
